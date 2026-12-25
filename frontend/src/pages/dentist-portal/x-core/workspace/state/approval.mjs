/**
 * A student's submission as the workspace shows it. The two people see the same record;
 * only what they can do with it differs.
 */

/** The submission that counts for a study: the one still waiting, else the latest. */
export function submissionOf(rows, studyId) {
  const own = (rows || []).filter((row) => Number(row.studyId) === Number(studyId));
  return own.find(({ status }) => status === 'pending') || own.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
}

export function approvalAuthor(event) {
  if (event?.action === 'decided') return 'DPJP';
  if (['submitted', 'resubmitted'].includes(event?.action)) return 'Mahasiswa';
  if (event?.action) return null;
  if (event?.status === 'pending') return 'Mahasiswa';
  if (['revision_requested', 'approved', 'rejected'].includes(event?.status)) return 'DPJP';
  return null;
}

export function latestDpjpDecision(submission) {
  const events = Array.isArray(submission?.decisionHistory) ? submission.decisionHistory : [];
  return events.findLast(event => approvalAuthor(event) === 'DPJP') ?? null;
}

/** The review note for the current decision, also used in the case brief. */
export function lastWord(submission) {
  const decision = latestDpjpDecision(submission);
  return decision?.status === submission?.status ? decision?.note || '' : '';
}

/** `null` when it may be sent; otherwise the name of the sentence that says why not. */
export const holdBack = (saveStatus) => ({ saving: 'saving', failed: 'failed', conflict: 'failed' }[saveStatus] || null);

/** Only a request to revise needs words: without them the student cannot know what to change. */
export const canDecide = (decision, note) => decision !== 'request_revision' || Boolean(note.trim());

export const needsAttention = (role, submission) => (role === 'supervisor' ? submission?.status === 'pending' : submission?.status === 'revision_requested');
