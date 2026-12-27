import { findCase, patientOf } from '../officialReport.mjs';
import { clearTyped, keepTyped, typedFor } from './typedReportStore.mjs';

/** What is written in the report by hand, in the order of the sheet. */
export const WORDS = Object.freeze(['chief_complaint', 'clinical_indication', 'clinical_notes', 'general_findings', 'conclusion', 'recommendation']);
export const NO_WORDS = Object.freeze(Object.fromEntries(WORDS.map((part) => [part, ''])));

export { clearTyped, keepTyped, typedFor };

/** What was typed, or else what was written for an earlier version of the report of this study. */
export async function wordsFor(study) {
  const known = typedFor(study) || !patientOf(study) ? null : await findCase(study);
  if (typedFor(study) || !known) return typedFor(study) || NO_WORDS; // it may have been typed meanwhile
  const before = { ...known.clinical_data, conclusion: known.conclusion };
  return Object.fromEntries(WORDS.map((part) => [part, String(before[part] || '')]));
}
