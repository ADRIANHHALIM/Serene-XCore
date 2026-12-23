import { toWireAnnotation } from './wireFormat.mjs';

export const DRAFT_VERSION = 2;
/** Written before drafts said what they were based on. Still found in browsers. */
export const OLD_DRAFT_VERSION = 1;
// A browser clock may run ahead of the server. Closer than this, the server is taken to be newer.
const CLOCK_MARGIN_MS = 60000;

export const getDeletedAnnotationIds = (knownIds, annotations = []) => {
  const currentIds = new Set((annotations || []).map((annotation) => annotation.id).filter(Boolean));
  return [...(knownIds || [])].filter((id) => !currentIds.has(id));
};

export const buildAnnotationDraftBackup = ({
  version,
  annotations = [],
  deletedAnnotationIds = [],
  updatedAt = new Date().toISOString(),
  origin,
}) => ({
  version,
  updatedAt,
  annotations: Array.isArray(annotations) ? annotations : [],
  deletedAnnotationIds: Array.isArray(deletedAnnotationIds) ? deletedAnnotationIds : [],
  ...(origin ? { origin } : {}),
});

export const readAnnotationDraftBackup = (raw, ...expectedVersions) => {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!expectedVersions.includes(parsed?.version) || !Array.isArray(parsed.annotations)) return null;
    return parsed;
  } catch {
    return null;
  }
};

// Sorted keys, because the database gives them back in its own order. Rounded, because the last
// digit of a number may differ after the way through the server.
const canonical = (value) => {
  if (typeof value === 'number') return Number(value.toPrecision(10));
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonical(value[key])]));
};

const digest = (text) => {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(36)}.${(a >>> 0).toString(36)}`;
};

/**
 * Stands for what a record says. The times of a row cannot tell who changed it: every save
 * writes the whole list again. What the server fills in by itself is left out.
 */
export const annotationSignature = (annotation) => {
  const said = toWireAnnotation(annotation);
  delete said.source_instance_key;
  delete said.confidence_score;
  return digest(JSON.stringify(canonical(said)));
};

export const signaturesOf = (annotations = []) => Object.fromEntries(
  annotations.filter(({ id }) => id).map((annotation) => [annotation.id, annotationSignature(annotation)]),
);

/** Adds what is being sent. Until the answer is in, the server may hold this or what it held before. */
export const withSent = (origin, { annotations, deletedAnnotationIds }) => {
  const sent = { ...origin.sent };
  const add = (id, signature) => { sent[id] = [...new Set([...(sent[id] || []), signature])]; };
  Object.entries(signaturesOf(annotations)).forEach(([id, signature]) => add(id, signature));
  deletedAnnotationIds.forEach((id) => add(id, null));
  return { ...origin, sent };
};

/** What the screen is based on once the server has answered a save. Rows it does not show are not part of it. */
export const originAfterSave = ({ annotations }, rows = []) => {
  const base = signaturesOf(annotations);
  const answered = signaturesOf(rows);
  Object.keys(base).forEach((id) => { base[id] = answered[id] ?? base[id]; });
  return { base, sent: {} };
};

/**
 * Puts a local draft on top of what the server has now. The draft decides about a record only
 * if the server still has what the draft was based on, or what this browser sent. Where somebody
 * else changed, added or deleted a record since, theirs stays.
 *
 * `server` holds the rows as they are shown, `signatures` those of the rows as they came.
 * Returns the records to show and whether any of it is still to be sent.
 */
export const mergeAnnotationDraft = ({ draft, server, signatures }) => {
  const { base = null, sent = {}, at = draft.updatedAt } = draft.origin || {};
  const madeAt = Date.parse(at) - CLOCK_MARGIN_MS;
  const drafted = new Map(draft.annotations.filter(({ id }) => id).map((annotation) => [annotation.id, annotation]));
  const deleted = new Set(draft.origin ? draft.deletedAnnotationIds : []);
  const untouched = (row) => (base
    ? base[row.id] === signatures[row.id] || Boolean(sent[row.id]?.includes(signatures[row.id]))
    : Date.parse(row.updated_at) < madeAt || Boolean(row.updated_at && drafted.get(row.id)?.updated_at === row.updated_at));
  let pending = false;

  const kept = server.flatMap((row) => {
    const mine = drafted.get(row.id);
    if (!mine) {
      // The list of deletions of an old draft may name records of others, so it is not followed.
      if (!(base || deleted.has(row.id)) || !untouched(row)) return [row];
      pending = true;
      return [];
    }
    if (!untouched(row) || annotationSignature(mine) === annotationSignature(row)) return [row];
    pending = true;
    return [{ ...mine, updated_at: row.updated_at }];
  });

  const present = new Set(server.map(({ id }) => id));
  const added = draft.annotations.filter((annotation) => {
    if (present.has(annotation.id)) return false;
    const wasThere = base ? base[annotation.id] && !sent[annotation.id]?.includes(null) : annotation.updated_at;
    return !wasThere;
  });
  return { annotations: [...kept, ...added], pending: pending || added.length > 0 };
};
