import { formatNumber, t } from '../strings.id.mjs';

/**
 * The way to an answer, in the order it happened: `thought` and `text` as the assistant
 * put them, and a `step` for everything it had the workspace do, with what came of it.
 */
export function withWords(trail, kind, text) {
  const last = trail.at(-1);
  return last?.kind === kind ? [...trail.slice(0, -1), { ...last, text: last.text + text }] : [...trail, { kind, text: text.trimStart() }].filter((entry) => entry.kind === 'step' || entry.text);
}

const copy = t.copilot;
const PLANE = { panoramic: 'pano', section: 'sections', cut: 'oblique', photo: 'image' }; // the others are called the same here
const lower = (text) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);
const glyphOf = (name, args) => (name === 'draw' ? args.kind || 'text' : { read_case: 'case', look: 'eye', probe: 'probe', segment: 'segment', erase: 'trash', show: args.screen ? 'view' : 'crosshairVisible', compare: 'compare', write: 'report' }[name]);
const doingOf = (name, args) => ({
  look: () => copy.did.look(lower(t.planes[PLANE[args.view] || args.view] || '')),
  draw: () => copy.did[args.kind || 'change'] || copy.did.draw(lower(t.kinds[args.kind] || '')),
}[name]?.() || copy.did[name]);

export const withStep = (trail, { call, name, args = {} }) => [...trail, { kind: 'step', call, name, args, glyph: glyphOf(name, args), title: doingOf(name, args), more: '', working: true }];

/** What a step came to, in the words of the workspace. */
function outcome(trail, { name, args }, { text, error }) {
  if (error) return { more: copy.refused, refused: text };
  const got = JSON.parse(text);
  const named = (ref) => trail.find((step) => step.ref === ref)?.object || '';
  const about = [got.name, got.value?.replaceAll(' ', '\u00a0')].filter(Boolean).join(', '); // a number stays with its unit
  return {
    read_case: () => ({ more: copy.objects(got.items.length) }),
    look: () => ({ more: args.tooth || got.slice?.split(' ')[0] || [got.toothUpper, got.toothLower].filter(Boolean).join('/'), zoom: args.zoom > 1 ? `×${formatNumber(args.zoom, args.zoom % 1 ? 1 : 0)}` : '' }),
    probe: () => { const known = got.values.filter(Number.isFinite); return { more: known.length ? copy.greys(known.length, formatNumber(Math.min(...known), 0), formatNumber(Math.max(...known), 0)) : '' }; },
    draw: () => (got.drafts ? { more: got.drafts.map((one) => one.name).join(', '), ref: got.drafts.map((one) => one.ref) } : { more: about, ref: got.ref, object: got.name }),
    segment: () => ({ more: about, ref: got.ref, object: got.name }),
    erase: () => (got.erased ? { more: named(got.erased) } : { more: got.name, ref: got.ref }),
    show: () => ({ more: args.ref || args.image ? got.shown : '' }),
    compare: () => ({ more: got.closed ? '' : copy.compared(got.changes.filter(({ older, newer }) => older && newer).length) }),
    write: () => ({ more: got.name, ref: got.ref, object: got.name }),
  }[name]();
}

export const endStep = (trail, call, sent, look = null) => trail.map((step) => (step.call === call
  ? { ...step, working: false, ...outcome(trail, step, sent), ...(sent.image && look ? { image: `data:image/jpeg;base64,${sent.image}`, look } : {}) }
  : step));

const numbered = ({ args, more }) => [t.planes[PLANE[args.view] || args.view]?.split(' ')[0], more].filter(Boolean).join(' ');

/** Pictures looked at one after another are one thing it did, whatever way they were cut. */
function together(looks) {
  const alike = looks.every(({ title }) => title === looks[0].title);
  return {
    kind: 'step',
    call: looks[0].call,
    glyph: looks[0].glyph,
    title: alike ? looks[0].title : copy.did.look(copy.pictures(looks.length)),
    more: alike && looks.length > 1 ? copy.pictures(looks.length) : '',
    working: looks.at(-1).working,
    pictures: looks.filter(({ image }) => image).map((look) => ({ call: look.call, image: look.image, look: look.look, wide: look.args.view === 'panoramic', name: alike ? look.more : numbered(look), about: [look.title, look.more, look.zoom].filter(Boolean).join(' ') })),
  };
}

/**
 * The answer is what was said last; everything before it is the way there. What it said on
 * the way heads what it did next, so a long way reads as a few sentences with their steps.
 */
export function readTrail(trail) {
  const answer = trail.at(-1)?.kind === 'text' ? trail.at(-1).text : '';
  const groups = [];
  let looks = null;
  for (const entry of answer ? trail.slice(0, -1) : trail) {
    if (entry.kind === 'text' || !groups.length) groups.push({ said: entry.kind === 'text' ? entry.text : '', rows: [] });
    const { rows } = groups.at(-1);
    if (entry.name === 'look' && !entry.refused) {
      if (looks) rows.pop(); else looks = [];
      looks.push(entry);
      rows.push(together(looks));
    } else {
      looks = null;
      if (entry.kind !== 'text') rows.push(entry);
    }
  }
  const drawn = new Set(trail.flatMap(({ ref }) => ref ?? []));
  trail.filter(({ name, refused }) => name === 'erase' && !refused).forEach(({ args }) => drawn.delete(args.ref));
  return { answer, groups, seen: trail.filter(({ image }) => image).length, drawn: drawn.size };
}

/** Plain writing as paragraphs and lists: marked lines, and lines under one that ends in a colon. */
export function blocksOf(writing) {
  const blocks = [];
  for (const part of writing.replaceAll('**', '').split(/\n\s*\n/)) {
    let listed = false;
    for (const line of part.split('\n').map((one) => one.trim()).filter(Boolean)) {
      const mark = /^[-•*]\s+/;
      if (listed || mark.test(line)) {
        if (!blocks.at(-1)?.items || !listed) blocks.push({ items: [] });
        listed = true;
        blocks.at(-1).items.push(line.replace(mark, ''));
      } else { blocks.push({ text: line }); listed = line.endsWith(':') ? 'next' : false; }
      if (listed === 'next') { blocks.push({ items: [] }); listed = true; }
    }
  }
  return blocks.filter(({ items }) => !items || items.length);
}
