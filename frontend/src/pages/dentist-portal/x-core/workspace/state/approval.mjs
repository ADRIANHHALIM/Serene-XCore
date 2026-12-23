/**
 * A student's submission as the workspace shows it. The two people see the same record;
 * only what they can do with it differs.
 */

/** The submission that counts for a study: the one still waiting, else the latest. */
export function submissionOf(rows, studyId) {
  const own = (rows || []).filter((row) => Number(row.studyId) === Number(studyId));
  return own.find(({ status }) => status === 'pending') || own.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
}

/**
 * What the other person wrote last. The record's own `note` is not used: a decision made
 * without a note leaves the student's old note standing there, as if the supervisor said it.
 */
export function lastWord(submission) {
  const events = Array.isArray(submission?.decisionHistory) ? submission.decisionHistory : [];
  const last = events[events.length - 1];
  return last?.status === submission?.status && last?.note ? last.note : '';
}

/** `null` when it may be sent; otherwise the name of the sentence that says why not. */
export const holdBack = (saveStatus) => ({ saving: 'saving', failed: 'failed', conflict: 'failed' }[saveStatus] || null);

/** Only a request to revise needs words: without them the student cannot know what to change. */
export const canDecide = (decision, note) => decision !== 'request_revision' || Boolean(note.trim());

export const needsAttention = (role, submission) => (role === 'supervisor' ? submission?.status === 'pending' : submission?.status === 'revision_requested');
