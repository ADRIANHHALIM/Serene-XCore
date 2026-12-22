import { aiHttp as httpClient } from '../../../../utils/httpClient';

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
  return res.data?.assignment;
};

export const resubmitStudentApproval = async (approvalId, payload = {}) => {
  const res = await httpClient.post(`/student-approvals/${approvalId}/resubmit`, payload);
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
