import { newId } from '../ids.mjs';
import { changeOf, changesBetween, placeOf as middleOf } from '../state/changes.mjs';
import { CONDITIONS, isTooth } from '../state/dentalCodes.mjs';
import { centreOfJoint, halfOf } from '../state/joints.mjs';
import { BRUSH_MM, ellipseEnds, FEWEST, POINTS_NEEDED } from '../state/measurements.mjs';
import { activeArch, archObject, archPoints, DIAMETERS, implantFrom, insertAlongArch, jawOf, LENGTHS, NERVE_DIAMETER, resizeImplant, sideOf } from '../state/plan.mjs';
import { asIfTaken, crosshairWorld, half, lookOf, SEGMENT_COLOURS, toothOfPoint, toothSitesOf } from '../state/workspaceState.mjs';
import { isTrusted, leftNear, through } from '../volume/align.mjs';
import { fromFlat, toFlat } from '../volume/arch.mjs';
import { centreOf, joined, outlined, painted } from '../volume/mask.mjs';
import { calibrate, mmPerUnit, offeredScale } from '../volume/radiograph.mjs';
import { sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';
import { PART_IDS, partsOn, switchPart } from '../volume/superstructure.mjs';
import { formatChange, formatMeasurement, t } from '../strings.id.mjs';
import { nameOf } from '../describe.mjs';
import { briefOf, draftOf, reviewOf } from './caseBrief.mjs';
import { pictureOf, VIEWS, withLine } from './pictures.mjs';
import { screenOf, setScreen } from './screen.mjs';

/** Something the assistant can put right by itself, said so that it can. */
class Refusal extends Error {}
const refuse = (text, code = 'refused') => { throw Object.assign(new Refusal(text), { code }); };
const LONGEST_MS = 100000; // another examination may have to come from the server first
const OF_PICTURE = ['window', 'slab', 'pano', 'sections', 'frames']; // how a picture was made, not where it is
const ONLY_HERE = ['arch', 'nerve', 'implant', 'joint', 'calibrate', 'keyview', 'segment']; // as for a person: with that examination open by itself

/** Short names for things that have long ones: o1, o2. The same for as long as the talk lasts. */
function names(prefix) {
  const known = new Map();
  return { of: (id) => { if (!known.has(id)) known.set(id, `${prefix}${known.size + 1}`); return known.get(id); }, id: (name) => [...known].find(([, one]) => one === name)?.[0] };
}
export async function until(test, signal) {
  for (const began = Date.now(); !test();) {
    if (signal?.aborted) refuse('Dihentikan.');
    if (Date.now() - began > LONGEST_MS) refuse('Belum selesai juga. Coba lagi nanti.');
    await new Promise((done) => { setTimeout(done, 100); }); // eslint-disable-line no-await-in-loop
  }
}

/**
 * What the assistant can do in the workspace: all that a person can, with the same data, tools
 * and measurements. What is on the screen changes at once. What belongs to the case is made as a
 * proposal, and only a person takes it over; the same goes for whatever would change or remove
 * what a person made. What is a person's word (that something was checked, that work is handed
 * in or approved, that a report is made) is not among it.
 *
 * `desk()` is the open workspace as it is now: its `state` and `dispatch`, and what lies around it.
 * `engines` find edges and joints and show the scan solid. `perform` shows a drawing being made and
 * `follow` where it looks, for whoever is watching.
 */
export function createHands({ desk, engines, paint, perform = async () => {}, follow = () => {} }) {
  const [objects, exams] = [names('o'), names('e')];
  const refOf = objects.of;
  const naming = { refOf };
  const pictures = new Map();
  const seenOn = new Map(); // the picture a proposal was made on, to look at it there again
  let found = null; // the last edge that was found by itself: { id, first, last }

  /** To be asked after every wait: it goes on only while nobody said stop and the same picture is open. */
  function going(signal) {
    const { image } = desk();
    return () => {
      if (signal?.aborted) refuse('Dihentikan.');
      if (desk().away || desk().image?.key !== image?.key) refuse('Pengguna membuka citra lain, jadi ini tidak jadi dibuat.');
    };
  }

  /* ---- where things are ---- */

  /** The open case, or the examination beside it: what is drawn there is kept and stored with that one. */
  function sideFor(exam = null) {
    const { state, dispatch, other } = desk();
    if (!exam) return { exam: null, state, dispatch };
    if (!other || exams.of(other.id) !== exam) refuse(`${exam} belum dibuka di samping kasus ini. Panggil compare.`);
    if (other.readOnly) return { exam, state: other.state, dispatch: () => refuse(`${exam} hanya bisa dilihat.`) };
    return { exam, state: other.state, dispatch: other.dispatch };
  }
  /** The same place in the examination `to`. */
  function carried(point, from, to) {
    if (from === to) return point;
    const { fit, back } = desk().comparison;
    const [x, y, z] = through(to ? fit : back, point);
    return [x, y, desk().state.volume.flat ? 0 : z];
  }

  /** The line of the jaw of the open case as it lies in the other examination: along it both are cut at the same places. */
  function lineIn(exam) {
    const { state } = desk();
    const points = archPoints(state);
    return points && { ...archObject(state), id: 'arch', kind: 'arch', points: points.map((point) => carried(point, null, exam)) };
  }

  /** An object or a proposal, and the examination it is in. */
  function objectOf(ref) {
    const id = objects.id(ref);
    const { state, other } = desk();
    for (const side of [sideFor(), ...(other ? [sideFor(exams.of(other.id))] : [])]) {
      const object = [...side.state.objects, ...side.state.proposals].find((one) => one.id === id);
      if (object) return [object, side];
    }
    if (id === 'arch' && archPoints(state)) return [{ id, kind: 'arch', planeId: 'axial', points: archPoints(state), label: '', automatic: true }, sideFor()];
    return refuse(`Tidak ada objek ${ref}. Panggil read_case.`);
  }
  const isDraft = (object, { state }) => state.proposals.some(({ id }) => id === object.id);

  function picture(name) {
    const on = pictures.get(name) || refuse(`Tidak ada citra ${name}. Panggil look dulu.`, 'unknown_picture');
    if (on.image !== desk().image?.key) refuse(`${name} dari citra lain di studi ini. Buka dulu citra itu dengan show.`);
    return on;
  }
  /** The pixels of a picture as places in the patient, or in the examination `exam` when it has to be that one. The panoramic and the solid scan have no depth to measure in. */
  function placesOn(name, points, { exam } = picture(name)) {
    const on = picture(name);
    if (on.exam !== exam) refuse(`${name} dari pemeriksaan yang lain. Semua titiknya harus di pemeriksaan yang sama.`);
    if (on.solid) refuse('3D hanya untuk melihat. Cari tempatnya di irisan.', 'volume_points');
    if (on.curved) refuse(`${t.refuse.pano} Panggil look dengan view section dan point dari citra ini.`, 'curved_points');
    if (points.some(([x, y]) => !(x >= 0 && y >= 0 && x <= on.width && y <= on.height))) refuse(`Titiknya di luar citra ${name}, yang berukuran ${on.width} × ${on.height}.`, 'point_bounds');
    return points.map(on.toWorld);
  }
  /** Where to look, in the examination `side`; `state` may have another line of the jaw to find teeth by. */
  function placeOf({ exam }, state, { tooth, ref, point }) {
    if (point) { const on = picture(point.picture); if (on.solid) refuse('3D tidak punya kedalaman. Pakai point dari irisan.'); return carried(on.toWorld([point.x, point.y]), on.exam, exam); }
    if (ref) { const [object, owner] = objectOf(ref); if (!object.points) refuse(`${ref} tidak punya tempat di citra.`); return carried(middleOf(object), owner.exam, exam); }
    const home = exam ? desk().state : state;
    if (!tooth) return carried(crosshairWorld(home), null, exam);
    if (home.volume.flat) refuse('Letak gigi tidak diketahui di foto. Pakai point dari citra yang sudah dilihat.');
    const site = toothSitesOf(home, /^[12]/.test(tooth) ? 'upper' : 'lower').find((one) => one.tooth === tooth);
    if (!site) refuse(`Letak gigi ${tooth} tidak diketahui di pemindaian ini.`);
    return carried(fromFlat(home.volume, [...activeArch(home).at(site.s).point, toFlat(home.volume, crosshairWorld(home))[2]]), null, exam);
  }

  /* ---- what is made ---- */

  /** What a drawing is, next to its shape: a new proposal, a better one, or one meant for the place of what a person made. */
  function identity({ state }, target, { tooth, finding, note, locked = false }) {
    if (tooth && !isTooth(tooth)) refuse(`${tooth} bukan nomor gigi FDI.`, 'tooth');
    const condition = finding ? CONDITIONS.find((one) => one.name === finding)?.code ?? refuse(`Temuan yang dikenal: ${CONDITIONS.map((one) => one.name).join(', ')}. Selain itu, tulis di note.`, 'finding') : target?.condition;
    // By its id: while it is being drawn anew, the person may have taken it over, changed it, or thrown it away.
    const isIt = ({ id }) => id === target?.id;
    const draft = state.proposals.find(isIt);
    const theirs = state.objects.find(isIt);
    if (theirs?.locked) refuse(`${refOf(target.id)} dikunci pengguna.`);
    const replaces = draft ? draft.replaces : theirs?.id ?? (target?.automatic ? target.id : null);
    // A second thought about what a person made takes the place of the first.
    const known = draft || (replaces && state.proposals.find((one) => one.replaces === replaces));
    return { id: known ? known.id : newId(), label: note ?? target?.label ?? '', tooth: tooth || target?.tooth || '', locked, ...(condition ? { condition } : {}), ...(replaces ? { replaces } : {}) };
  }
  const enough = (kind, spots) => { const need = POINTS_NEEDED[kind]; if (Number.isFinite(need) ? spots.length !== need : spots.length < FEWEST[kind]) refuse(`${kind} butuh ${Number.isFinite(need) ? need : `paling sedikit ${FEWEST[kind]}`} titik.`, 'point_count'); };

  /** How the screen comes to show what was seen on a picture. Its brightness and the thickness of slices stay the person's. */
  function showing({ look, near, planeId, exam, place }, point = null) {
    const { state } = desk();
    const at = point || (exam ? place : null);
    const seen = exam ? { layout: state.layout, maximized: state.maximized, jaw: state.jaw } : Object.fromEntries(Object.entries(look).filter(([part]) => !OF_PICTURE.includes(part)));
    return { near, planeId, volume: sideFor(exam).state.volume, look: { ...seen, ...(at && !state.volume.flat ? { crosshair: worldToIndex(state.volume, carried(at, exam, null)) } : {}) } };
  }
  async function act(what, signal) {
    const still = going(signal);
    await perform(what, signal);
    still();
  }

  /** Adds the proposal and shows the assistant what became of it, on the picture it was made on. */
  function propose({ exam }, object, on = null) {
    const { state, dispatch } = sideFor(exam);
    dispatch({ type: 'propose', object });
    if (on) seenOn.set(object.id, on);
    const now = { ...state, proposals: [...state.proposals.filter(({ id }) => id !== object.id), object] };
    const seen = on || seenOn.get(object.id);
    return { ...draftOf(now, object, refOf), about: object.id, ...(seen ? { image: paint(pictureOf(now, seen.taking), now, refOf) } : {}) };
  }

  const sizes = ({ diameter, length }) => {
    if ((diameter && !DIAMETERS.includes(diameter)) || (length && !LENGTHS.includes(length))) refuse(`Diameter yang ada: ${DIAMETERS.join(', ')}. Panjang: ${LENGTHS.join(', ')}.`);
    return { ...(diameter ? { diameter } : {}), ...(length ? { length } : {}) };
  };
  /** What stands on an implant, exactly as asked. */
  function topped(implant, { top = partsOn(implant), abutmentAngle: angle }) {
    if (!top.length && !implant.parts) return {};
    return { parts: PART_IDS.reduce((made, id) => ({ ...made, ...switchPart(made, id, { on: top.includes(id), ...(id === 'abutment' && angle !== undefined ? { angle } : {}) }) }), implant).parts };
  }
  const curveOf = (volume, points) => activeArch({ volume, objects: [{ kind: 'arch', points }] }) || refuse('Garisnya terlalu pendek untuk sebuah rahang.');
  /** The middle of the teeth on another line of the jaw: where it was put, or at the same place as before. */
  function middleOn(state, points, midline) {
    const { volume } = state;
    const old = archObject(state)?.midline ?? null;
    const at = (midline && toFlat(volume, placesOn(midline.picture, [[midline.x, midline.y]], { exam: null })[0])) || (old !== null && activeArch(state).at(old).point);
    return at ? curveOf(volume, points).locate(at).s : null;
  }

  /** The kinds that are more than points on a picture. `mark` is everything else. */
  const DRAW = {
    async mark({ kind, side, name, points = [], target, words, signal }) {
      const { state } = side;
      if (!(kind in POINTS_NEEDED)) refuse(`${kind} tidak digambar di sini. Untuk bagian yang bervolume, pakai segment.`);
      if (kind === 'perio' && !state.volume.flat) refuse('perio hanya untuk foto 2D. Di CBCT, ukur dengan distance.');
      if (kind === 'probe' && state.volume.flat) refuse('probe hanya untuk CBCT.');
      const spots = placesOn(name, points);
      enough(kind, spots);
      const on = picture(name);
      identity(side, target, words); // what it would refuse, it refuses before anything is drawn
      await act({ kind, points: spots, ...showing(on, middleOf({ points: spots })) }, signal);
      return propose(side, {
        ...identity(sideFor(side.exam), target, words), kind, planeId: on.planeId,
        ...(on.axes ? { sliceAxes: on.axes } : {}),
        points: kind === 'ellipse' ? ellipseEnds(...points).map(on.toWorld) : spots,
        ...(kind === 'brush' ? { width: BRUSH_MM / (mmPerUnit(state.volume) ?? 0.1) } : {}),
      }, on);
    },

    async implant({ kind, side, name, points = [], target, words, signal }) {
      const { state } = side;
      const { volume } = state;
      const spots = placesOn(name, points);
      if (volume.flat && !volume.scale) refuse(t.refuse.implantNoScale);
      enough(kind, spots);
      const on = picture(name);
      const placed = implantFrom(...spots, { length: null, ...sizes(words), mm: mmPerUnit(volume) ?? 1 });
      if (!placed) refuse('Kedua titiknya terlalu dekat.');
      const tooth = words.tooth || target?.tooth || (volume.flat ? '' : toothOfPoint(state, spots[0], jawOf(volume, placed)));
      const implant = { ...identity(side, target, { ...words, tooth }), kind, planeId: null, ...placed, boneChecked: false };
      await act({ kind, points: implant.points, diameter: implant.diameter, ...showing(on, middleOf(implant)) }, signal);
      return propose(side, { ...implant, ...topped({ ...implant, parts: target?.parts }, words), ...identity(sideFor(side.exam), target, { ...words, tooth }) }, on);
    },

    async nerve({ kind, side, name, points = [], trace, target, words, signal }) {
      const { state } = side;
      const { volume } = state;
      const spots = (trace || points.map(([x, y]) => ({ picture: name, x, y }))).map(({ picture: on, x, y }) => placesOn(on, [[x, y]], side)[0]);
      if (spots.length < 2) refuse('nerve butuh paling sedikit 2 titik.');
      const line = spots.reduce((all, spot) => { const at = insertAlongArch(state, all, spot); return [...all.slice(0, at), spot, ...all.slice(at)]; }, []);
      // A jaw has one canal on each side.
      const own = target || [...state.proposals, ...state.objects].find((o) => o.kind === kind && half(state, o.points[0]) === half(state, line[0])) || null;
      identity(side, own, words);
      const middle = line[Math.floor(line.length / 2)];
      const on = volume.flat ? picture(trace?.[0].picture || name) : { taking: { view: 'panoramic', place: middle } };
      await act({ kind, points: line, volume, planeId: volume.flat ? 'image' : null, look: volume.flat ? on.look : { layout: 'arch', crosshair: worldToIndex(volume, middle) } }, signal);
      return propose(side, { ...identity(sideFor(), own, words), kind, planeId: null, points: line, side: sideOf(volume, line[0]), diameter: words.diameter || own?.diameter || NERVE_DIAMETER, unchecked: volume.flat ? [] : line.map((_, i) => i) }, on);
    },

    /** The one line of the jaw. Says how far it lies from the one in use, which is what is judged. */
    async arch({ kind, side, name, points = [], words, signal }) {
      const { state } = side;
      const { volume } = state;
      const on = picture(name);
      if (on.planeId !== 'axial') refuse(t.refuse.arch);
      const spots = placesOn(name, points);
      if (spots.length < 3) refuse('arch butuh paling sedikit 3 titik, dari ujung satu sisi ke ujung sisi lain.');
      const flat = (point) => toFlat(volume, point);
      const line = flat(spots[0])[0] <= flat(spots.at(-1))[0] ? spots : [...spots].reverse(); // from the patient's right, as every other one
      const curve = curveOf(volume, line);
      const known = state.proposals.find((o) => o.kind === kind) || archObject(state) || { id: 'arch', automatic: true };
      const old = activeArch(state);
      const apart = old && Array.from({ length: Math.floor(curve.length / 2) }, (_, i) => Math.abs(old.locate(curve.at(i * 2).point).outside));
      identity(side, known, words);
      await act({ kind, points: line, ...showing(on) }, signal);
      const made = propose(side, { ...identity(sideFor(), known, words), kind, planeId: 'axial', points: line, midline: middleOn(state, line, words.midline) }, on);
      return { ...made, ...(apart ? { apartFromPresentMm: { average: Number((apart.reduce((a, b) => a + b, 0) / apart.length).toFixed(1)), most: Number(Math.max(...apart).toFixed(1)) } } : {}) };
    },

    /** One joint at a point, one by its two poles, or both without being shown where. */
    async joint({ kind, side, name, points = [], words, signal }) {
      const { state } = side;
      const { volume } = state;
      if (volume.flat) refuse('joint hanya untuk CBCT.');
      const spots = name ? placesOn(name, points) : [];
      if (spots.length > 2) refuse('joint butuh satu titik di kepala sendi, dua titik di kedua kutubnya, atau tanpa titik untuk mencari keduanya.');
      const still = going(signal);
      if (spots.length) await act({ kind: spots.length > 1 ? 'jointPoles' : kind, points: spots, ...showing(picture(name), spots[0]) }, signal);
      const finder = engines.finder(volume);
      const all = (spots.length ? [spots.length > 1 ? await finder.spaces(spots) : await finder.at(spots[0])] : await finder.both()).filter(Boolean);
      still();
      if (!all.length) refuse(spots.length ? 'Kepala sendi tidak dikenali di titik itu. Coba titik di tengahnya, atau kedua kutubnya di axial.' : t.joint.nothing);
      const on = (joint) => (o) => o.kind === kind && halfOf(volume, centreOfJoint(o)) === halfOf(volume, centreOfJoint(joint)); // each side has one
      const free = all.filter((joint) => !sideFor().state.objects.find(on(joint))?.locked);
      const made = (free.length ? free : all).map((joint) => {
        const centre = centreOfJoint(joint);
        const now = sideFor();
        const own = [...now.state.proposals, ...now.state.objects].find(on(joint)) || null;
        return propose(now, { ...identity(now, own, words), kind, planeId: null, side: sideOf(volume, centre), points: joint.points, spaces: joint.spaces, checked: false }, { taking: { view: 'axial', place: centre } });
      });
      if (made.length === 1) return made[0];
      return { drafts: made.map(({ about, image, ...said }) => said), about: made.map(({ about }) => about), image: made[0].image };
    },

    /** What a known length on a photograph makes of its scale, or the scale that is on offer. */
    async calibrate({ kind, side, name, points = [], target, words, signal }) {
      const { volume } = side.state;
      if (!volume.flat) refuse('Ukuran CBCT sudah diketahui. calibrate hanya untuk foto.');
      const known = side.state.proposals.find((o) => o.kind === kind) || target;
      if (!name) {
        const offered = offeredScale(volume) || refuse('calibrate butuh dua titik di ujung benda, dan length: panjang sebenarnya dalam mm.');
        return propose(side, { ...identity(side, known, words), kind, planeId: 'image', points: [volume.dimensions.map((size) => size / 2)], offered });
      }
      const spots = placesOn(name, points);
      enough(kind, spots);
      const { problem } = calibrate(spots, words.length);
      if (problem) refuse(problem === 'length' ? 'calibrate butuh length: panjang sebenarnya dalam mm.' : t.bar.scaleProblem[problem]);
      const on = picture(name);
      await act({ kind, points: spots, ...showing(on) }, signal);
      return propose(side, { ...identity(sideFor(), known, words), kind, planeId: 'image', points: spots, lengthMm: words.length }, on);
    },

    /** A picture as it was seen, kept with the case and in its report. */
    async keyview({ kind, side, name, words }) {
      const on = picture(name);
      if (on.planeId === 'oblique') refuse('Potongan miring tidak bisa disimpan. Simpan irisan yang memuat tempat yang sama.', 'oblique_keyview');
      const { comparison } = desk();
      const pair = comparison?.active && (on.planeId === 'image' || side.state.volume.planes?.[on.planeId]) ? { compare: { exam: comparison.exam.id, stacked: comparison.stacked } } : {}; // with both on the screen it is a view of both
      const made = propose(side, { ...identity(side, null, words), kind, planeId: null, points: [on.place], look: { ...lookOf(side.state), ...on.look, maximized: on.planeId === 'image' ? null : on.planeId, facing: undefined, ...pair, ...(on.solid ? { volumeImage: on.url } : {}) } });
      return { ...made, ...(pair.compare ? { together: exams.of(pair.compare.exam) } : {}) };
    },
  };

  /** What is said about an object, or how large it is, with its place as it was. */
  function reword(known, side, words) {
    const { volume } = side.state;
    const target = { ...known };
    delete target.removes;
    const patch = target.kind === 'implant' ? sizes(words) : {};
    const own = {
      implant: () => ({ ...resizeImplant(target, patch, mmPerUnit(volume) ?? 1), ...topped(target, words), ...(Object.keys(patch).length ? { boneChecked: false } : {}) }),
      nerve: () => ({ diameter: words.diameter || target.diameter }),
      arch: () => ({ midline: middleOn(side.state, target.points, words.midline) }),
      calibrate: () => ({ lengthMm: words.length || target.lengthMm }),
    }[target.kind]?.();
    delete target.automatic; // it is somebody's from now on
    return propose(side, { ...target, ...own, ...identity(side, known, words) });
  }

  /** What was measured in both examinations and how it changed. */
  function changes() {
    const { state, other, comparison: { back, olderFirst } } = desk();
    return changesBetween(state, other.state, back).map(({ here, there, values: [mine, theirs] }) => {
      const [older, newer] = olderFirst ? [theirs, mine] : [mine, theirs];
      const change = older && newer && changeOf(older, newer);
      return {
        name: here ? nameOf(here, state.objects) : nameOf(there, other.state.objects), ...(here ? { here: refOf(here.id) } : {}), ...(there ? { there: refOf(there.id) } : {}),
        older: older ? formatMeasurement(older) : null, newer: newer ? formatMeasurement(newer) : null, ...(change ? { change: change.same ? t.compare.same : formatChange(change) } : {}),
      };
    });
  }
  /** Which one it is, without a date: how much older or newer than the open one. */
  function examsOf({ comparison }) {
    const days = (exam) => Math.round((new Date(exam.day) - new Date(comparison.day)) / 86400000);
    const when = (exam) => { const by = days(exam); if (exam.own) return 'studi yang sama'; if (!Number.isFinite(by)) return 'tanggal tidak diketahui'; return by ? `${Math.abs(by)} hari lebih ${by < 0 ? 'lama' : 'baru'}` : 'hari yang sama'; };
    return comparison.exams.map((exam) => ({ exam: exams.of(exam.id), picture: exam.image.modality || (exam.image.flat ? 'foto 2D' : 'CBCT'), when: when(exam), ...(comparison.active && comparison.attached?.id === exam.id ? { open: true } : {}) }));
  }
  const imagesOf = ({ images, image }) => images.map(({ key, flat, modality }, i) => ({ image: `f${i + 1}`, picture: modality || (flat ? 'foto 2D' : 'CBCT'), ...(key === image.key ? { open: true } : {}) }));
  async function open(name, signal) {
    const { images, image, openImage } = desk();
    const wanted = images?.[Number(name.slice(1)) - 1] || refuse(images ? `Citra di studi ini: ${imagesOf(desk()).map((one) => one.image).join(', ')}.` : 'Studi ini hanya punya satu citra.');
    if (wanted.key === image.key) return;
    openImage(wanted.key);
    await until(() => desk().image.key === wanted.key && desk().ready, signal);
  }

  const tools = {
    read_case: async () => {
      const at = desk();
      const words = at.report ? Object.entries(await at.report().catch(() => ({}))).filter(([, text]) => text) : [];
      return {
        ...briefOf(at.state, refOf),
        findingNames: CONDITIONS.map(({ name }) => name),
        views: VIEWS[at.state.volume.flat ? 'photo' : 'scan'],
        implantSizesMm: { diameter: DIAMETERS, length: LENGTHS },
        ...screenOf(at, naming),
        ...(at.images?.length > 1 ? { images: imagesOf(at) } : {}),
        ...(at.comparison?.exams.length ? { otherExams: examsOf(at) } : {}),
        ...(words.length ? { report: Object.fromEntries(words) } : {}),
        ...(at.approval ? { review: reviewOf(at.approval) } : {}),
      };
    },

    look: ({ view, exam, tooth, ref, point, line, from: sides = ['front'], ...how }) => {
      const [about, owner] = ref ? objectOf(ref) : [null, null];
      const isOwn = ['across', 'along'].includes(view);
      const side = sideFor(isOwn && owner ? owner.exam : exam);
      // The panoramic and the sections follow the line of the jaw: also one that is only proposed, when that is looked at.
      const isLine = about?.kind === 'arch';
      const jawLine = isLine && !about.automatic ? about : side.exam && lineIn(side.exam);
      const state = withLine(side.state, jawLine);
      const { volume } = state;
      const known = VIEWS[volume.flat ? 'photo' : 'scan'];
      if (!known.includes(view)) refuse(`Pandangan di kasus ini: ${known.join(', ')}.`);
      if (['panoramic', 'section'].includes(view) && !activeArch(state)) refuse('Garis rahang belum ada di sini, jadi panoramik dan potongan melintang belum bisa dilihat.');
      if (view === 'cut' && !line) refuse('cut butuh line: dua titik di citra yang sudah dilihat.');
      if (isOwn && !['implant', 'joint'].includes(about?.kind)) refuse(`${view} butuh ref sebuah implan atau sendi rahang.`);
      const place = placeOf(side, state, { tooth, point, ref: isLine ? null : ref });
      const name = `p${pictures.size + 1}`;
      const belongs = { exam: side.exam, image: desk().image?.key };
      const bring = { ...(side.exam ? { exam: desk().other.id } : {}), image: belongs.image }; // what has to be open to see it on the screen
      if (view === 'volume') {
        const facing = { sides, zoom: how.zoom, at: tooth || ref || point ? place : null };
        const { url, width, height } = engines.solid(volume).take(asIfTaken(state), facing) || refuse(t.volumeFailed);
        const look = { layout: 'volume', facing, crosshair: worldToIndex(volume, place) };
        pictures.set(name, { ...belongs, solid: true, planeId: 'volume', place, width, height, look, url });
        follow({ kind: 'look', points: [place], ...showing(pictures.get(name)) });
        return { picture: name, view: t.planes.volume, canMark: false, canSaveView: !side.exam, from: sides, widthPx: width, heightPx: height, image: url.split(',')[1], look: { ...look, ...bring } };
      }
      const from = view === 'cut' && picture(line.picture);
      const over = (point) => carried(point, from.exam, side.exam);
      const ends = from && placesOn(line.picture, [line.from, line.to]).map(over);
      const [origin, ...steps] = from ? [[0, 0], [1, 0], [0, 1]].map((pixel) => over(from.toWorld(pixel))) : [];
      const cut = from && { line: ends, directions: steps.map((step) => step.map((value, axis) => value - origin[axis])) };
      const taking = { view, about, cut, place, jawLine, ...how };
      const taken = pictureOf(side.state, taking);
      const on = { ...taken, taking, surface: null, ...belongs }; // the pixels are not needed again, only the way back from them
      pictures.set(name, on);
      follow({ kind: taken.curved ? 'nerve' : 'look', points: [taken.place], ...showing(on) });
      return { picture: name, ...(side.exam ? { exam: side.exam } : {}), ...taken.says,
        canMark: !on.curved, canSaveView: !side.exam && on.planeId !== 'oblique',
        widthPx: taken.width, heightPx: taken.height, ...(mmPerUnit(volume) ? { mmPerPx: Number((mmPerUnit(volume) / taken.scale).toFixed(4)) } : {}), image: paint(taken, side.state, refOf), look: { ...showing(on).look, ...(about ? { id: about.id } : {}), ...bring } };
    },

    probe: ({ picture: name, points, along }) => {
      const on = picture(name);
      if (on.solid) refuse('3D tidak punya nilai abu. Pakai irisan.');
      const { volume } = sideFor(on.exam).state;
      const spots = points.map(on.toWorld);
      const between = ([a, b]) => Array.from({ length: 40 }, (_, i) => a.map((value, axis) => value + (((b[axis] - value) * i) / 39)));
      const values = (along && spots.length > 1 ? between(spots) : spots).map((spot) => { const stored = sampleNearest(volume, worldToIndex(volume, spot)); return stored === null ? null : Math.round(storedToNative(volume, stored)); });
      return { values, lowest: volume.valueRange[0], highest: volume.valueRange[1] };
    },

    draw: async ({ picture: name, kind: asked, points, trace, ref, ...words }, signal) => {
      const [target, owner] = ref ? objectOf(ref) : [null, null];
      const kind = asked || target?.kind || refuse('Sebutkan kind, atau ref yang mau diubah.');
      if (target && target.kind !== kind && !isDraft(target, owner)) refuse(`${ref} bukan ${kind}. Untuk menggantinya, gambar dengan jenis yang sama.`);
      if (owner?.exam && ONLY_HERE.includes(target.kind)) refuse(t.compare.refuse);
      if (target && !name && !trace) return reword(target, owner, words);
      const from = name || trace?.[0].picture;
      if (!from && !['joint', 'calibrate'].includes(kind)) refuse(`${kind} butuh picture: citra yang sudah dilihat.`);
      const side = sideFor(from ? picture(from).exam : null);
      if (owner && owner.exam !== side.exam) refuse(`${ref} ada di pemeriksaan yang lain. Gambar di citra dari sana.`);
      if (side.exam && ONLY_HERE.includes(kind)) refuse(t.compare.refuse);
      return (DRAW[kind] || DRAW.mark)({ kind, side, name, points, trace, target, words, signal });
    },

    segment: async ({ picture: name, points = [], ref, brush, radiusMm = 2, level, ...words }, signal) => {
      const [target, side] = ref ? objectOf(ref) : [null, sideFor()];
      const { volume } = side.state;
      if (volume.flat) refuse('segment hanya untuk CBCT. Di foto, pakai draw dengan region.');
      if (target && target.kind !== 'segment') refuse(`${ref} bukan segmentasi.`);
      if (side.exam || (name && picture(name).exam)) refuse(t.compare.refuse);
      const still = going(signal);
      let shape;
      let edge = null;
      if (level !== undefined) {
        if (!target || found?.id !== target.id) refuse('level hanya untuk area yang terakhir dicari dari satu titik.');
        edge = { ...found, level: Math.max(found.first, Math.min(found.last, Math.round(level))) };
        shape = { mask: await engines.segmenter(volume).shape(edge.level), keys: null };
      } else {
        const spots = placesOn(name, points);
        const on = picture(name);
        const plane = volume.planes[on.planeId];
        if (!brush && spots.length > 1 && (spots.length < FEWEST.segmentOutline || !plane)) refuse('Satu titik di dalam area, atau batasnya dengan 3 titik atau lebih di irisan axial, coronal, atau sagittal.');
        if (brush === 'remove' && !target) refuse('remove butuh ref segmentasi yang mau dikurangi.');
        const kind = (brush && { add: 'segmentPaint', remove: 'segmentErase' }[brush]) || (spots.length > 1 ? 'segmentOutline' : 'segment');
        await act({ kind, points: spots, ...showing(on, spots[0]) }, signal);
        found = null; // corrected by hand, or searched for elsewhere, it is no longer what was found
        if (brush) shape = { mask: painted(target?.mask || null, volume, spots, radiusMm, brush === 'add' ? 1 : 0), keys: target?.keys ?? null };
        else if (spots.length === 1) {
          const { mask, ...how } = await engines.segmenter(volume).find(spots[0]);
          if (!mask) refuse(t.segment.nothing);
          if (!target) edge = how;
          shape = { mask: target ? joined(target.mask, mask, volume) : mask, keys: null, sure: how.sure };
        } else {
          const { axis } = plane.n;
          const drawn = outlined(target?.mask || null, volume, { axis, n: Math.round(worldToIndex(volume, spots[0])[axis]), polygon: spots }, target?.keys?.axis === axis ? target.keys.at : []);
          shape = { mask: drawn.mask, keys: { axis, at: drawn.keys } };
        }
      }
      still();
      if (!shape.mask) refuse(t.segment.nothing);
      const { sure, ...own } = shape;
      const now = sideFor();
      const colour = target?.colour ?? [...now.state.objects, ...now.state.proposals].filter(({ kind }) => kind === 'segment').length % SEGMENT_COLOURS.length;
      const made = propose(now, { ...identity(now, target, words), kind: 'segment', planeId: null, ...own, colour, checked: false, points: [centreOf(shape.mask, volume)] }, name ? picture(name) : null);
      if (edge) found = { ...edge, id: made.about };
      return { ...made, ...(sure === undefined ? {} : { edgeClear: sure }), ...(edge && edge.last > edge.first ? { level: edge.level, levelFrom: edge.first, levelTo: edge.last } : {}) };
    },

    erase: ({ ref }) => {
      const [object, side] = objectOf(ref);
      if (isDraft(object, side)) { side.dispatch({ type: 'discard', id: object.id }); return { erased: ref }; }
      if (object.automatic) refuse('Garis rahang otomatis tidak bisa dihapus, hanya diganti.');
      if (side.exam && ONLY_HERE.includes(object.kind)) refuse(t.compare.refuse);
      if (object.locked) refuse(`${ref} dikunci pengguna.`);
      const known = side.state.proposals.find(({ replaces }) => replaces === object.id);
      return propose(side, { ...object, id: known?.id ?? newId(), replaces: object.id, removes: true });
    },

    show: async ({ ref, picture: name, image, screen }, signal) => {
      if (!ref && !name && !image && !screen) refuse('Sebutkan ref, picture, image, atau screen.');
      const on = name && (pictures.get(name) || refuse(`Tidak ada citra ${name}. Panggil look dulu.`, 'unknown_picture'));
      if (image) await open(image, signal);
      else if (on && on.image !== desk().image?.key) await open(imagesOf(desk())[desk().images.findIndex(({ key }) => key === on.image)].image, signal);
      const wrong = screen && setScreen(desk(), screen, naming);
      if (wrong) refuse(wrong);
      if (on) desk().dispatch({ type: 'look', look: { ...on.look, ...showing(on).look, window: on.exam ? undefined : on.look.window } });
      const [object, side] = ref ? objectOf(ref) : [null, null];
      if (object?.points && !object.automatic) (side.exam ? desk().there ?? side : side).dispatch({ type: 'focus', id: object.id });
      const said = [image, name, object && nameOf(object, [...side.state.objects, ...side.state.proposals])].filter(Boolean);
      return { shown: said.join(', ') || 'layar diatur', ...(object && !object.automatic ? { about: object.id } : {}) };
    },

    compare: async ({ exam, how, near, same }, signal) => {
      const { comparison } = desk();
      if (!comparison?.exams.length) refuse(t.compare.none);
      if (!exam) { comparison.close(); return { closed: true }; }
      const wanted = comparison.exams.find(({ id }) => exams.of(id) === exam) || refuse(`Pemeriksaan lain pasien ini: ${examsOf(desk()).map((one) => one.exam).join(', ')}.`);
      if (!comparison.active || comparison.attached?.id !== wanted.id) comparison.choose(wanted.id);
      const now = () => desk().comparison;
      const laid = () => { if (now().retry) refuse('Pemeriksaan itu tidak bisa dimuat.'); return now().attached?.id === wanted.id && desk().other?.id === wanted.id && desk().other.ready && now().fit && !now().busy; };
      await until(laid, signal);
      if (how) now().setStacked(how === 'stacked');
      const spot = ({ picture: on, x, y }, side) => { if ((picture(on).exam ? 'there' : 'here') !== side) refuse('here dari citra kasus ini, there dari citra pemeriksaan di sampingnya.'); return placesOn(on, [[x, y]])[0]; };
      if (same || near) {
        if (same) { if (!now().match(same.map((pair) => spot(pair.here, 'here')), same.map((pair) => spot(pair.there, 'there')))) refuse('Titiknya tidak cocok. Di foto, dua pasang titik yang berjauhan.'); }
        else if (desk().state.volume.flat) refuse('Di foto, samakan dua pasang titik lewat same.');
        else now().near(now().fit, spot(near, 'here'));
        await new Promise((done) => { setTimeout(done, 200); });
        await until(laid, signal);
      }
      const { by, like, left, failed } = now();
      const { flat } = desk().state.volume;
      const apart = flat ? null : leftNear(left, near ? spot(near, 'here') : crosshairWorld(desk().state));
      return {
        exam, laidBy: { whole: 'seluruh pemindaian', near: 'tempat itu', spots: 'titik yang disamakan', hand: 'digeser' }[by] || 'belum disejajarkan',
        trusted: flat ? by === 'spots' : by !== 'hand' && isTrusted({ like, left }), ...(Number.isFinite(apart) ? { apartHereMm: Number(apart.toFixed(1)) } : {}), ...(failed ? { note: t.compare.failed } : {}),
        changes: changes(),
      };
    },

    write: async ({ part, text }, signal) => {
      const still = going(signal);
      const now = await desk().report().catch(() => refuse('Isi laporan belum bisa dimuat.'));
      still();
      const { state } = sideFor();
      const known = state.proposals.find((o) => o.kind === 'words' && o.part === part);
      const object = { id: known?.id ?? newId(), kind: 'words', part, text: text.trim(), instead: now[part] || '' };
      desk().dispatch({ type: 'propose', object });
      return { ref: refOf(object.id), name: nameOf(object, []), draft: true, ...(now[part] ? { insteadOf: now[part] } : {}), about: object.id };
    },
  };

  /** `about` is the object a call was about and `look` the place it saw; they stay here and lead the person there. */
  return async function work(name, args, signal) {
    try {
      await until(() => !desk().away && desk().ready !== false, signal); // a picture is making place for another, or its drawings are still coming
      const { image, about, look, ...value } = await tools[name](args, signal);
      return { about, look, sent: { text: JSON.stringify(value), ...(image ? { image } : {}) } };
    } catch (error) {
      if (!(error instanceof Refusal)) console.warn('[Copilot] Alat gagal:', name, error);
      return { sent: { text: error instanceof Refusal ? error.message : 'Alat ini gagal di workspace.', error: true, code: error instanceof Refusal ? error.code : 'workspace_error' } };
    }
  };
}
