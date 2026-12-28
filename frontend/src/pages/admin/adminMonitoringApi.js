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

export async function listAdminStudies({
  q = '',
  ownerId = '',
  ownerRole = 'all',
  status = 'all',
  modalityKind = 'all',
  fromDate = '',
  toDate = '',
  sortBy = 'created_at',
  sortDir = 'desc',
  page = 1,
  pageSize = 25,
} = {}) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set('q', q.trim());
  if (ownerId) params.set('owner_id', String(ownerId));
  if (ownerRole && ownerRole !== 'all') params.set('owner_role', ownerRole);
  if (status && status !== 'all') params.set('status', status);
  if (modalityKind && modalityKind !== 'all') params.set('modality_kind', modalityKind);
  if (fromDate) params.set('from_date', fromDate);
  if (toDate) params.set('to_date', toDate);
  if (sortBy) params.set('sort_by', sortBy);
  if (sortDir) params.set('sort_dir', sortDir);
  params.set('page', String(page));
  params.set('page_size', String(pageSize));
  const res = await http.get(`/admin/studies?${params.toString()}`);
  return res.data;
}

export async function getAdminStudySummary(studyId) {
  const res = await http.get(`/admin/studies/${encodeURIComponent(studyId)}/summary`);
  return res.data;
}

export async function getAdminStorageSummary({ refresh = false } = {}) {
  const res = await http.get(`/admin/storage/summary${refresh ? '?refresh=true' : ''}`);
  return res.data;
}

export async function listAdminStorageUsers({
  q = '',
  role = 'all',
  planCode = 'all',
  quotaState = 'all',
  sortBy = 'used_bytes',
  sortDir = 'desc',
  page = 1,
  pageSize = 25,
} = {}) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set('q', q.trim());
  if (role && role !== 'all') params.set('role', role);
  if (planCode && planCode !== 'all') params.set('plan_code', planCode);
  if (quotaState && quotaState !== 'all') params.set('quota_state', quotaState);
  if (sortBy) params.set('sort_by', sortBy);
  if (sortDir) params.set('sort_dir', sortDir);
  params.set('page', String(page));
  params.set('page_size', String(pageSize));
  const res = await http.get(`/admin/storage/users?${params.toString()}`);
  return res.data;
}

export async function getAdminStorageBreakdown() {
  const res = await http.get('/admin/storage/breakdown');
  return res.data;
}

export async function listAdminDeletionJobs(status = 'all') {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await http.get(`/admin/deletion-jobs${qs}`);
  return res.data;
}

export async function scanAdminStorageOrphans() {
  const res = await http.get('/admin/storage/orphans');
  return res.data;
}

function buildAiParams({
  range = '30d',
  fromDate = '',
  toDate = '',
  role = 'all',
  userId = '',
  provider = 'all',
  model = 'all',
  status = 'all',
  page = 1,
  pageSize = 25,
} = {}) {
  const params = new URLSearchParams();
  if (fromDate || toDate) {
    if (fromDate) params.set('from_date', fromDate);
    if (toDate) params.set('to_date', toDate);
  } else if (range) {
    params.set('range', range);
  }
  if (role && role !== 'all') params.set('role', role);
  if (userId) params.set('user_id', String(userId));
  if (provider && provider !== 'all') params.set('provider', provider);
  if (model && model !== 'all') params.set('model', model);
  if (status && status !== 'all') params.set('status', status);
  if (page) params.set('page', String(page));
  if (pageSize) params.set('page_size', String(pageSize));
  return params.toString();
}

export async function getAdminAiSummary(filters = {}) {
  const res = await http.get(`/admin/ai-usage/summary?${buildAiParams(filters)}`);
  return res.data;
}

export async function getAdminAiTrends(filters = {}) {
  const res = await http.get(`/admin/ai-usage/trends?${buildAiParams(filters)}`);
  return res.data;
}

export async function getAdminAiUsers(filters = {}) {
  const res = await http.get(`/admin/ai-usage/users?${buildAiParams(filters)}`);
  return res.data;
}

export async function getAdminAiModels(filters = {}) {
  const res = await http.get(`/admin/ai-usage/models?${buildAiParams(filters)}`);
  return res.data;
}

export async function listAdminAiRequests(filters = {}) {
  const res = await http.get(`/admin/ai-usage/requests?${buildAiParams(filters)}`);
  return res.data;
}

export async function getAdminActivity({ days = 14, kind = 'all', limit = 60 } = {}) {
  const params = new URLSearchParams();
  if (days) params.set('days', String(days));
  if (kind && kind !== 'all') params.set('kind', kind);
  if (limit) params.set('limit', String(limit));
  const res = await http.get(`/admin/activity?${params.toString()}`);
  return res.data;
}

export async function getAdminSystemHealth() {
  const res = await http.get('/admin/system-health');
  return res.data;
}

export async function listAdminAuditLogs({
  action = 'all',
  resourceType = 'all',
  outcome = 'all',
  page = 1,
  pageSize = 25,
} = {}) {
  const params = new URLSearchParams();
  if (action && action !== 'all') params.set('action', action);
  if (resourceType && resourceType !== 'all') params.set('resource_type', resourceType);
  if (outcome && outcome !== 'all') params.set('outcome', outcome);
  params.set('page', String(page));
  params.set('page_size', String(pageSize));
  const res = await http.get(`/admin/audit-logs?${params.toString()}`);
  return res.data;
}
