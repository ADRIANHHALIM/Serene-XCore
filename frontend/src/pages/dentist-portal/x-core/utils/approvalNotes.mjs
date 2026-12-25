export function approvalNotes(approval) {
  const history = Array.isArray(approval?.decisionHistory) ? approval.decisionHistory : [];
  const version = Number(approval?.submissionVersion || 1);
  const events = history.filter(event => Number(event.version) === version);
  const student = events.findLast(event => ['submitted', 'resubmitted'].includes(event.action));
  const review = events.findLast(event => event.action === 'decided');
  // Legacy rows have a shared note field. Its author is ambiguous without history.
  return { student: student?.note || '', review: review?.note || '', submittedAt: student?.at || (version === 1 ? approval?.createdAt : null) || null };
}
