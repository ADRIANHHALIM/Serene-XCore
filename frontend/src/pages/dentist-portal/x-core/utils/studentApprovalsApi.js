import httpClient from '../../../../utils/httpClient';

export const APPROVALS_UPDATED_EVENT = 'xcore:approvals-updated';

export function notifyApprovalsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(APPROVALS_UPDATED_EVENT));
  }
}

function studentSeenKey(userId) {
  return `xcore.student.seenApprovalDecisions.${userId || 'anon'}`;
}

export function studentDecisionToken(item) {
  if (!item?.id) return '';
  return `${item.id}:${item.status || ''}:${item.submissionVersion || 1}`;
}

export function readStudentSeenDecisions(userId) {
  if (typeof window === 'undefined' || !userId) return new Set();
  try {
    const raw = localStorage.getItem(studentSeenKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function markStudentDecisionSeen(userId, item) {
  if (typeof window === 'undefined' || !userId || !item) return;
  if (item.status !== 'approved' && item.status !== 'rejected') return;
  const token = studentDecisionToken(item);
  if (!token) return;
  const seen = readStudentSeenDecisions(userId);
  if (seen.has(token)) return;
  seen.add(token);
  try {
    localStorage.setItem(studentSeenKey(userId), JSON.stringify([...seen]));
  } catch {
    // Ignore storage errors
  }
  notifyApprovalsUpdated();
}

export function countStudentAttentionItems(items, userId) {
  const seen = readStudentSeenDecisions(userId);
  return (items || []).filter((item) => {
    if (item.status === 'revision_requested') return true;
    if (item.status === 'approved' || item.status === 'rejected') {
      return !seen.has(studentDecisionToken(item));
    }
    return false;
  }).length;
}

export const listSupervisorDentists = async () => {
  const res = await httpClient.get('/student-supervisors/dentists');
  return res.data?.dentists || [];
};

export const listStudentSupervisors = async () => {
  const res = await httpClient.get('/student-supervisors');
  return res.data?.assignments || [];
};

export const assignStudentSupervisor = async (payload) => {
  const res = await httpClient.post('/student-supervisors', payload);
  notifyApprovalsUpdated();
  return res.data?.assignment;
};

export const resubmitStudentApproval = async (approvalId, payload = {}) => {
  const res = await httpClient.post(`/student-approvals/${approvalId}/resubmit`, payload);
  notifyApprovalsUpdated();
  return res.data?.approval;
};

export const listDpjpApprovals = async (status = 'pending') => {
  const res = await httpClient.get('/student-approvals', {
    params: status && status !== 'all' ? { status } : {},
  });
  return {
    approvals: res.data?.approvals || [],
    pendingCount: Number(res.data?.pendingCount || 0),
  };
};

export const decideStudentApproval = async (approvalId, decision, note = '') => {
  const res = await httpClient.post(`/student-approvals/${approvalId}/decision`, {
    decision,
    note: note || undefined,
  });
  notifyApprovalsUpdated();
  return res.data?.approval;
};

export const getStudentApprovalDetail = async (approvalId) => {
  const res = await httpClient.get(`/student-approvals/${approvalId}/detail`);
  return res.data;
};

export const getStudyImplantPlan = async (studyId, seriesUid = 'default') => {
  const res = await httpClient.get(`/x-core/studies/${studyId}/implant-plan`, {
    params: { seriesUid: seriesUid || 'default' },
  });
  return res.data;
};

export const saveStudyImplantPlan = async (studyId, payload) => {
  const res = await httpClient.put(`/x-core/studies/${studyId}/implant-plan`, payload);
  return res.data;
};

export const createCaseShare = async (caseId, payload) => {
  const res = await httpClient.post(`/x-core/analysis-cases/${caseId}/shares`, payload);
  return res.data;
};

export const listCaseShares = async (caseId) => {
  const res = await httpClient.get(`/x-core/analysis-cases/${caseId}/shares`);
  return res.data?.shares || [];
};

export const revokeCaseShare = async (caseId, recipientId) => {
  const res = await httpClient.delete(`/x-core/analysis-cases/${caseId}/shares/${recipientId}`);
  return res.data;
};
