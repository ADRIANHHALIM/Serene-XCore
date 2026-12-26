import { http } from '../../utils/httpClient';

export async function listAdminRegistrations({ status = 'pending', role = 'all', q = '' } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (role && role !== 'all') params.set('role', role);
  if (q && q.trim()) params.set('q', q.trim());
  const qs = params.toString();
  const res = await http.get(`/admin/registrations${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function decideAdminRegistration(userId, decision, reason = '') {
  const payload = { decision };
  if (reason && reason.trim()) {
    payload.reason = reason.trim();
  }
  const res = await http.post(`/admin/registrations/${encodeURIComponent(userId)}/decision`, payload);
  return res.data;
}
