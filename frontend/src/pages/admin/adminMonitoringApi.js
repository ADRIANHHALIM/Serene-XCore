import { http } from '../../utils/httpClient';

export async function getAdminOverview({ days = 30 } = {}) {
  const params = new URLSearchParams();
  if (days) params.set('days', String(days));
  const qs = params.toString();
  const res = await http.get(`/admin/overview${qs ? `?${qs}` : ''}`);
  return res.data;
}
