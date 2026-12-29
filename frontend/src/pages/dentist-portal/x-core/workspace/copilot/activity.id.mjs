import { formatNumber, t } from '../strings.id.mjs';
import { nameOf } from '../describe.mjs';
import { readTrail } from './trail.mjs';

// Keep presentation separate from tool payloads. Only known screen controls
// belong in the timeline, never the raw arguments or the report text.
export const activity = {
  steps: (n) => `${n} langkah`,
  running: 'Sedang berjalan', stopped: 'Dihentikan', interrupted: 'Terputus',
  waiting: 'Menyiapkan jawaban', writing: 'Menulis jawaban',
  refused: 'Ditolak', why: 'Lihat alasan',
};
const layouts = { mpr: 'layoutMpr', arch: 'layoutArch', implant: 'layoutImplant', volume: 'layoutVolume', tmj: 'layoutTmj' };
const drawings = {
  distance: 'Mengukur jarak', angle: 'Mengukur sudut', axes: 'Mengukur sudut dua garis',
  path: 'Mengukur panjang jalur', perio: 'Mengukur rasio CEJ–Crest', probe: 'Mengukur nilai voxel',
  keyview: 'Membuat draf tampilan', implant: 'Merencanakan implan', nerve: 'Menelusuri kanalis mandibula',
  text: 'Menambahkan anotasi teks', arrow: 'Menambahkan panah',
};
const pages = { report: t.report.title, help: t.help.title, palette: 'Pencarian' };
const label = (labels, key) => typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : '';
const mm = (value) => `${formatNumber(value, Number.isInteger(value) ? 0 : 1)} mm`;
const onOff = (state, what) => `${state ? 'Mengaktifkan' : 'Menonaktifkan'} ${what}`;
const visibility = (state, what) => `${state ? 'Menampilkan' : 'Menyembunyikan'} ${what}`;
const directions = (from) => [from].flat().map((key) => label(t.view.sides, key)).filter(Boolean).join(' / ');

// The first action supplies the icon and heading. A single call can change
// several controls, so retain the other changes as supporting detail.
function screenActions(screen, history) {
  const actions = [];
  const add = (glyph, title) => actions.push({ glyph, title });
  const mode = label(layouts, screen.layout);
  if (mode) {
    const target = t.toolbar.labels[mode];
    const previous = history.at(-1);
    const verb = !previous || previous === mode ? 'Menampilkan' : history.includes(mode) ? 'Kembali ke' : 'Beralih ke';
    add(mode, `${verb} ${target}`);
  }
  if (screen.layout != null && !mode) add('grid', 'Mengubah tata letak');
  if (screen.reset) add('resetViews', 'Mengembalikan tampilan awal');
  if (screen.enlarged === null && !mode) add('restore', 'Menampilkan semua bidang');
  if (label(t.planes, screen.enlarged)) add('maximize', `Memperbesar ${t.planes[screen.enlarged]}`);
  const facing = directions(screen.from3d);
  if (facing) add('viewDirection', `Arah 3D · ${facing}`);
  if (screen.seeThrough3d != null) add('seeThrough', onOff(screen.seeThrough3d, 'transparansi 3D'));
  if (screen.brightness) {
    const { width, center } = screen.brightness;
    const preset = label(t.presets, screen.brightness);
    const levels = Number.isFinite(width) && Number.isFinite(center) ? `W/L · ${formatNumber(width, 0)} / ${formatNumber(center, 0)}` : 'Mengatur kecerahan';
    add('window', preset ? `Preset · ${preset}` : levels);
  }
  if (screen.inverted != null) add('invert', onOff(screen.inverted, 'inversi warna'));
  if (label(t.view.filters, screen.filter)) add('filter', `Filter · ${label(t.view.filters, screen.filter)}`);
  if (screen.mirrored != null) add('mirror', screen.mirrored ? 'Mencerminkan citra' : 'Membatalkan pencerminan');
  if (screen.turned != null) add('rotateRight', `Rotasi citra · ${formatNumber(screen.turned, 0)}°`);
  if (screen.slabMm != null) add('view', screen.slabMm === 0 ? t.view.slabSingle : `${t.view.slab} · ${mm(screen.slabMm)}`);
  if (screen.slabShows) add('view', `Proyeksi · ${screen.slabShows === 'max' ? t.view.slabMax : t.view.slabMean}`);
  if (screen.panoramicMm != null) add('layoutArch', `${t.view.pano} · ${mm(screen.panoramicMm)}`);
  if (screen.sectionMm != null) add('view', `${t.view.sectionThickness} · ${mm(screen.sectionMm)}`);
  if (screen.sectionEveryMm != null) add('view', `${t.view.sectionGap} · ${mm(screen.sectionEveryMm)}`);
  if (screen.positionLines != null) add('crosshairVisible', visibility(screen.positionLines, 'garis posisi'));
  if (screen.drawings != null) add(screen.drawings ? 'eye' : 'eyeOff', visibility(screen.drawings, 'anotasi'));
  if (Array.isArray(screen.hidden)) add(screen.hidden.length ? 'eyeOff' : 'eye', screen.hidden.length ? `Menyembunyikan ${t.copilot.objects(screen.hidden.length)}` : 'Menampilkan semua objek');
  if (screen.panel === null) add('panel', 'Menutup panel');
  if (label(t.panels, screen.panel)) add(screen.panel, `Membuka panel ${t.panels[screen.panel]}`);
  if (screen.page === null) add('restore', 'Menutup dialog');
  if (label(pages, screen.page)) add(screen.page, `Membuka ${pages[screen.page]}`);
  if (label(t.toolbar.labels, screen.tool)) add(screen.tool, `Memilih alat ${t.toolbar.labels[screen.tool]}`);
  if (screen.toolStays != null) add('keepTool', onOff(screen.toolStays, 'mode alat tetap'));
  return actions;
}

function describe(step, history) {
  const { name, args, refused, working, more } = step;
  if (name === 'show') {
    const [main, ...rest] = screenActions(args.screen ?? {}, history);
    if (main && !refused && !working && label(layouts, args.screen.layout)) history.push(main.glyph);
    const target = args.ref ? 'Menampilkan objek' : args.image ? 'Membuka citra' : args.picture ? 'Menampilkan citra' : step.title;
    const detail = [...rest.map((action) => action.title), more || args.picture].filter(Boolean).join(' · ');
    return { ...step, title: target, ...main, more: refused ? more : detail };
  }
  if (name === 'compare' && !args.exam) return { ...step, title: 'Menutup perbandingan' };
  if (name === 'erase' && !working && !refused) return { ...step, title: step.ref ? 'Mengusulkan penghapusan' : 'Menghapus draf' };
  if (name === 'write') {
    const part = nameOf({ kind: 'words', part: args.part });
    if (part) return { ...step, title: `Menulis draf · ${part}`, more: more === part ? '' : more };
  }
  if (name === 'draw') return { ...step, title: args.kind ? label(drawings, args.kind) || step.title : 'Mengubah draf' };
  if (name === 'look' && !refused) {
    const place = args.tooth ? `Regio ${args.tooth}` : more;
    return { ...step, more: [place, directions(args.from), step.zoom].filter(Boolean).join(' · '), zoom: '' };
  }
  return step;
}

export function readActivity(trail) {
  const history = [];
  const entries = trail.map((entry) => entry.kind === 'step' ? describe(entry, history) : entry);
  const result = readTrail(entries);
  // Adjacent image requests share a row. Count the visible actions, not thumbnails.
  const steps = result.groups.flatMap(({ rows }) => rows.filter(({ kind }) => kind === 'step'));
  const last = steps.at(-1);
  return { ...result, count: steps.length, current: last && !last.refused ? last.title : '' };
}
