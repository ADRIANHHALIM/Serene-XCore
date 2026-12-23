import { findCase, patientOf } from '../officialReport.mjs';

/** What is written in the report by hand, in the order of the sheet. */
export const WORDS = Object.freeze(['chief_complaint', 'clinical_indication', 'clinical_notes', 'general_findings', 'conclusion', 'recommendation']);
export const NO_WORDS = Object.freeze(Object.fromEntries(WORDS.map((part) => [part, ''])));
// Text that was typed outlives the sheet for as long as the app is open. It is about a
// patient, so it is not written to the browser's storage.
const typed = new Map();

export const typedFor = (study) => typed.get(study.id) || null;
export const keepTyped = (study, words) => { typed.set(study.id, words); };
export const clearTyped = () => { typed.clear(); };

/** What was typed, or else what was written for an earlier version of the report of this study. */
export async function wordsFor(study) {
  const known = typedFor(study) || !patientOf(study) ? null : await findCase(study);
  if (typedFor(study) || !known) return typedFor(study) || NO_WORDS; // it may have been typed meanwhile
  const before = { ...known.clinical_data, conclusion: known.conclusion };
  return Object.fromEntries(WORDS.map((part) => [part, String(before[part] || '')]));
}
