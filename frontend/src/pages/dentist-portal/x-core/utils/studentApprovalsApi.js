import httpClient from '../../../../utils/httpClient';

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
