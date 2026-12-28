import { http } from '../../utils/httpClient';

export async function getAdminOverview({ days = 30 } = {}) {
  const params = new URLSearchParams();
  if (days) params.set('days', String(days));
  const qs = params.toString();
  const res = await http.get(`/admin/overview${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function listAdminUsers({
  q = '',
  role = 'all',
  registrationStatus = 'all',
  enabled = 'all',
  sortBy = 'created_at',
  sortDir = 'desc',
  page = 1,
  pageSize = 25,
} = {}) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set('q', q.trim());
  if (role && role !== 'all') params.set('role', role);
  if (registrationStatus && registrationStatus !== 'all') {
    params.set('registration_status', registrationStatus);
  }
  if (enabled && enabled !== 'all') params.set('enabled', enabled);
  if (sortBy) params.set('sort_by', sortBy);
  if (sortDir) params.set('sort_dir', sortDir);
  params.set('page', String(page));
  params.set('page_size', String(pageSize));
  const res = await http.get(`/admin/users?${params.toString()}`);
  return res.data;
}

export async function getAdminUserDetail(userId) {
  const res = await http.get(`/admin/users/${encodeURIComponent(userId)}`);
  return res.data;
}
