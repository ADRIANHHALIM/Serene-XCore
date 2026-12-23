import { nameOf } from '../describe.mjs';
import { newId } from '../ids.mjs';
import { CONDITIONS, isTooth } from '../state/dentalCodes.mjs';
import { ellipseEnds, FEWEST, POINTS_NEEDED } from '../state/measurements.mjs';
import { activeArch, DIAMETERS, implantFrom, insertAlongArch, jawOf, LENGTHS, NERVE_DIAMETER, sideOf } from '../state/plan.mjs';
import { crosshairWorld, half, SEGMENT_COLOURS, toothOfPoint, toothSitesOf } from '../state/workspaceState.mjs';
import { fromFlat, toFlat } from '../volume/arch.mjs';
import { centreOf, joined, outlined } from '../volume/mask.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';
import { t } from '../strings.id.mjs';
import { briefOf, itemOf, withProposals } from './caseBrief.mjs';
import { pictureOf, VIEWS } from './pictures.mjs';

/** Something the assistant can put right by itself, said so that it can. */
class Refusal extends Error {}
const refuse = (text) => { throw new Refusal(text); };
const middleOf = (points) => points[0].map((_, axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);

/**
 * What the assistant can do in the workspace: read the case, look at any plane, read grey
 * values, draw and correct proposals, and bring the screen somewhere. It works with the
 * same data, tools and measurements as a person. What a person drew only changes when a
 * person takes over a proposal that is meant for its place. `grow` finds what lies at a point.
 * `perform` shows a drawing being made and `follow` where it looks, for whoever is watching.
 */
export function createHands({ stateOf, dispatch, paint, grow, perform = async () => {}, follow = () => {} }) {
  const refs = new Map(); // id of an object -> the short name the assistant knows it by, for as long as the talk lasts
  const pictures = new Map();
  const refOf = (id) => { if (!refs.has(id)) refs.set(id, `o${refs.size + 1}`); return refs.get(id); };
  const objectOf = (ref) => { const { objects, proposals } = stateOf(); return [...objects, ...proposals].find(({ id }) => refs.get(id) === ref) || refuse(`Tidak ada objek ${ref}. Panggil read_case.`); };
  const picture = (name) => pictures.get(name) || refuse(`Tidak ada citra ${name}. Panggil look dulu.`);

  /** The pixels of a picture as places in the patient. The panoramic has no depth to measure in. */
  function placesOn(name, points) {
    const on = picture(name);
    if (on.curved) refuse(`${t.refuse.pano} Panggil look dengan view section dan point dari citra ini.`);
    if (points.some(([x, y]) => !(x >= 0 && y >= 0 && x <= on.width && y <= on.height))) refuse(`Titiknya di luar citra ${name}, yang berukuran ${on.width} × ${on.height}.`);
    return points.map(on.toWorld);
  }

  /** What a new drawing is, next to its shape: a new proposal, a better one, or one meant for the place of what a person drew. */
  function identity(state, target, { tooth, finding, note }) {
    if (tooth && !isTooth(tooth)) refuse(`${tooth} bukan nomor gigi FDI.`);
    const condition = finding ? CONDITIONS.find((one) => one.name === finding)?.code ?? refuse(`Temuan yang dikenal: ${CONDITIONS.map((one) => one.name).join(', ')}. Selain itu, tulis di note.`) : target?.condition;
    // By its id: while it is being drawn anew, the person may have taken it over, changed it, or thrown it away.
    const isIt = ({ id }) => id === target?.id;
    const draft = state.proposals.find(isIt);
    const theirs = state.objects.find(isIt);
    if (theirs?.locked) refuse(`${refOf(target.id)} dikunci pengguna.`);
    const replaces = draft ? draft.replaces : theirs?.id;
    return { id: draft ? draft.id : newId(), label: note ?? target?.label ?? '', tooth: tooth || target?.tooth || '', locked: false, ...(condition ? { condition } : {}), ...(replaces ? { replaces } : {}) };
  }

  /** How the screen comes to show what was seen on a picture. The brightness stays the person's. */
  const lookOf = ({ look, near }, point) => {
    const { volume } = stateOf();
    return { near, look: { ...look, window: undefined, ...(point && !volume.flat ? { crosshair: worldToIndex(volume, point) } : {}) } };
  };
  async function act(what, signal) {
    await perform(what, signal);
    if (signal?.aborted) refuse('Dihentikan.');
  }

  /** Adds the proposal and shows the assistant what became of it, on the picture it was drawn on. */
  function propose(object, seenOn) {
    dispatch({ type: 'propose', object });
    const state = stateOf();
    const now = { ...state, proposals: [...state.proposals.filter(({ id }) => id !== object.id), object] };
    return { ...itemOf(withProposals(now), object, [...now.objects, ...now.proposals], refOf), draft: true, ...(object.replaces ? { replaces: refOf(object.replaces) } : {}), about: object.id, image: paint(pictureOf(now, seenOn), now, refOf) };
  }

  function placeOf(state, { tooth, ref, point }) {
    if (point) return picture(point.picture).toWorld([point.x, point.y]);
    if (ref) return middleOf(objectOf(ref).points);
    if (!tooth) return crosshairWorld(state);
    if (state.volume.flat) refuse('Letak gigi tidak diketahui di foto. Pakai point dari citra yang sudah dilihat.');
    const site = toothSitesOf(state, /^[12]/.test(tooth) ? 'upper' : 'lower').find((one) => one.tooth === tooth);
    if (!site) refuse(`Letak gigi ${tooth} tidak diketahui di pemindaian ini.`);
    return fromFlat(state.volume, [...activeArch(state).at(site.s).point, toFlat(state.volume, crosshairWorld(state))[2]]);
  }

  const tools = {
    read_case: () => {
      const state = stateOf();
      return {
        ...briefOf(state, refOf),
        views: VIEWS[state.volume.flat ? 'photo' : 'scan'],
        brightness: [...Object.keys(state.presets), ...(state.volume.flat ? ['caries', 'endo', 'perio'] : [])],
        implantSizesMm: { diameter: DIAMETERS, length: LENGTHS },
      };
    },

    look: ({ view, tooth, ref, point, line, ...how }) => {
      const state = stateOf();
      const known = VIEWS[state.volume.flat ? 'photo' : 'scan'];
      if (!known.includes(view)) refuse(`Pandangan di kasus ini: ${known.join(', ')}.`);
      if (['panoramic', 'section'].includes(view) && !activeArch(state)) refuse('Garis rahang belum ada, jadi hanya axial, coronal, dan sagittal yang bisa dilihat.');
      if (view === 'cut' && !line) refuse('cut butuh line: dua titik di citra yang sudah dilihat.');
      const at = view === 'cut' && picture(line.picture).toWorld;
      const cut = at && { line: placesOn(line.picture, [line.from, line.to]), directions: [[1, 0], [0, 1]].map((step) => at(step).map((value, axis) => value - at([0, 0])[axis])) };
      const taking = { view, cut, place: placeOf(state, { tooth, ref, point }), ...how };
      const taken = pictureOf(state, taking);
      const name = `p${pictures.size + 1}`;
      pictures.set(name, { ...taken, taking, image: null, surface: null }); // the pixels are not needed again, only the way back from them
      follow({ kind: taken.curved ? 'nerve' : 'look', points: [taken.place], planeId: taken.planeId, ...lookOf(taken) });
      return { picture: name, ...taken.says, widthPx: taken.width, heightPx: taken.height, ...(mmPerUnit(state.volume) ? { mmPerPx: Number((mmPerUnit(state.volume) / taken.scale).toFixed(4)) } : {}), image: paint(taken, state, refOf), look: lookOf(taken).look };
    },

    probe: ({ picture: name, points, along }) => {
      const { volume } = stateOf();
      const on = picture(name);
      const spots = points.map(on.toWorld);
      const between = ([a, b]) => Array.from({ length: 40 }, (_, i) => a.map((value, axis) => value + (((b[axis] - value) * i) / 39)));
      const values = (along && spots.length > 1 ? between(spots) : spots).map((point) => { const stored = sampleNearest(volume, worldToIndex(volume, point)); return stored === null ? null : Math.round(storedToNative(volume, stored)); });
      return { values, lowest: volume.valueRange[0], highest: volume.valueRange[1] };
    },

    draw: async ({ picture: name, kind, points, trace, ref, diameter, length, ...words }, signal) => {
      const state = stateOf();
      const { volume } = state;
      let target = ref ? objectOf(ref) : null;
      if (target && target.kind !== kind && !state.proposals.includes(target)) refuse(`${ref} bukan ${kind}. Untuk menggantinya, gambar dengan jenis yang sama.`);

      if (kind === 'nerve') {
        const spots = (trace || (points || []).map(([x, y]) => ({ picture: name, x, y }))).map(({ picture: on, x, y }) => placesOn(on, [[x, y]])[0]);
        if (spots.length < 2) refuse('nerve butuh paling sedikit 2 titik.');
        const line = spots.reduce((all, spot) => { const at = insertAlongArch(state, all, spot); return [...all.slice(0, at), spot, ...all.slice(at)]; }, []);
        // A jaw has one canal on each side.
        target ||= [...state.proposals, ...state.objects].find((o) => o.kind === 'nerve' && half(state, o.points[0]) === half(state, line[0])) || null;
        identity(state, target, words); // what it would refuse, it refuses before anything is drawn
        const middle = line[Math.floor(line.length / 2)];
        await act({ kind, points: line, planeId: volume.flat ? 'image' : null, look: volume.flat ? picture(trace?.[0].picture || name).look : { layout: 'arch', crosshair: worldToIndex(volume, middle) } }, signal);
        return propose({ ...identity(stateOf(), target, words), kind, planeId: null, points: line, side: sideOf(volume, line[0]), diameter: diameter || NERVE_DIAMETER, unchecked: volume.flat ? [] : line.map((_, i) => i) }, volume.flat ? picture(trace?.[0].picture || name).taking : { view: 'panoramic', place: middle });
      }

      const spots = placesOn(name, points || []);
      if (kind === 'implant' && volume.flat && !volume.scale) refuse(t.refuse.implantNoScale);
      if (kind === 'perio' && !volume.flat) refuse('perio hanya untuk foto 2D. Di CBCT, ukur dengan distance.');
      const need = POINTS_NEEDED[kind];
      if (Number.isFinite(need) ? spots.length !== need : spots.length < FEWEST[kind]) refuse(`${kind} butuh ${Number.isFinite(need) ? need : `paling sedikit ${FEWEST[kind]}`} titik.`);
      const on = picture(name);
      const object = { ...identity(state, target, words), kind, planeId: on.planeId, points: kind === 'ellipse' ? ellipseEnds(...points).map(on.toWorld) : spots };
      if (kind === 'implant') {
        if ((diameter && !DIAMETERS.includes(diameter)) || (length && !LENGTHS.includes(length))) refuse(`Diameter yang ada: ${DIAMETERS.join(', ')}. Panjang: ${LENGTHS.join(', ')}.`);
        const placed = implantFrom(...object.points, { ...(diameter ? { diameter } : {}), length: length ?? null, mm: mmPerUnit(volume) ?? 1 });
        if (!placed) refuse('Kedua titiknya terlalu dekat.');
        Object.assign(object, placed, { planeId: null, boneChecked: false });
        object.tooth ||= volume.flat ? '' : toothOfPoint(state, object.points[0], jawOf(volume, object));
      }
      const [a, b] = kind === 'ellipse' ? points : [];
      const hand = kind === 'ellipse' ? [a, b].map(on.toWorld) : object.points;
      await act({ kind, points: hand, planeId: on.planeId, diameter: object.diameter, ...lookOf(on, middleOf(hand)) }, signal);
      return propose({ ...object, ...identity(stateOf(), target, words), tooth: object.tooth }, on.taking);
    },

    segment: async ({ picture: name, points, ref, ...words }, signal) => {
      const { volume } = stateOf();
      if (volume.flat) refuse('segment hanya untuk CBCT. Di foto, pakai draw dengan region.');
      const target = ref ? objectOf(ref) : null;
      if (target && target.kind !== 'segment') refuse(`${ref} bukan segmentasi.`);
      const spots = placesOn(name, points);
      const plane = volume.planes[picture(name).planeId];
      let shape;
      let sure = null;
      if (spots.length > 1 && (spots.length < FEWEST.segmentOutline || !plane)) refuse('Satu titik di dalam area, atau batasnya dengan 3 titik atau lebih di irisan axial, coronal, atau sagittal.');
      await act({ kind: spots.length > 1 ? 'segmentOutline' : 'segment', points: spots, planeId: picture(name).planeId, ...lookOf(picture(name), spots[0]) }, signal);
      if (spots.length === 1) {
        const found = await grow(spots[0]);
        if (signal?.aborted) refuse('Dihentikan.');
        if (!found.mask) refuse(t.segment.nothing);
        sure = found.sure;
        shape = { mask: target ? joined(target.mask, found.mask, volume) : found.mask, keys: null };
      } else {
        const { axis } = plane.n;
        const drawn = outlined(target?.mask || null, volume, { axis, n: Math.round(worldToIndex(volume, spots[0])[axis]), polygon: spots }, target?.keys?.axis === axis ? target.keys.at : []);
        shape = { mask: drawn.mask, keys: { axis, at: drawn.keys } };
      }
      if (!shape.mask) refuse(t.segment.nothing);
      const state = stateOf();
      const colour = target?.colour ?? [...state.objects, ...state.proposals].filter(({ kind }) => kind === 'segment').length % SEGMENT_COLOURS.length;
      return { ...propose({ ...identity(state, target, words), kind: 'segment', planeId: null, ...shape, colour, checked: false, points: [centreOf(shape.mask, volume)] }, picture(name).taking), ...(sure === null ? {} : { edgeClear: sure }) };
    },

    erase: ({ ref }) => {
      const { id } = objectOf(ref);
      if (!stateOf().proposals.some((one) => one.id === id)) refuse(`${ref} milik pengguna, bukan draf. Hanya draf yang bisa dihapus.`);
      dispatch({ type: 'discard', id });
      return { erased: ref };
    },

    show: ({ ref, picture: name }) => {
      if (!ref) { dispatch({ type: 'look', look: (name ? picture(name) : refuse('Sebutkan ref atau picture.')).look }); return { shown: name }; }
      const object = objectOf(ref);
      dispatch({ type: 'focus', id: object.id });
      const { objects, proposals } = stateOf();
      return { shown: nameOf(object, [...objects, ...proposals]), about: object.id };
    },
  };

  /** `about` is the object a call was about and `look` the place it saw; they stay here and lead the person there. */
  return async function work(name, args, signal) {
    try {
      const { image, about, look, ...value } = await tools[name](args, signal);
      return { about, look, sent: { text: JSON.stringify(value), ...(image ? { image } : {}) } };
    } catch (error) {
      if (!(error instanceof Refusal)) console.warn('[Copilot] Alat gagal:', name, error);
      return { sent: { text: error instanceof Refusal ? error.message : 'Alat ini gagal di workspace.', error: true } };
    }
  };
}
