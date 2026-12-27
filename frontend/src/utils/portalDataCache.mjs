// In-memory portal session cache (RAM only, never persisted to browser storage).
// Cleared on logout, login, and token expiry via clearClinicalClientCache.
const studiesByScope = new Map();
const approvalsByScope = new Map();
const approvalBadgeByUser = new Map();

export function getCachedStudies(scopeKey) {
  if (!scopeKey) return null;
  return studiesByScope.get(scopeKey) || null;
}

export function setCachedStudies(scopeKey, studies) {
  if (!scopeKey) return;
  if (Array.isArray(studies)) {
    studiesByScope.set(scopeKey, studies);
  } else {
    studiesByScope.delete(scopeKey);
  }
}

export function getCachedApprovals(scopeKey) {
  if (!scopeKey) return null;
  return approvalsByScope.get(scopeKey) || null;
}

export function setCachedApprovals(scopeKey, items) {
  if (!scopeKey) return;
  if (Array.isArray(items)) {
    approvalsByScope.set(scopeKey, items);
  } else {
    approvalsByScope.delete(scopeKey);
  }
}

export function getCachedApprovalsBadge(userId) {
  if (userId == null) return 0;
  return approvalBadgeByUser.get(String(userId)) ?? 0;
}

export function setCachedApprovalsBadge(userId, count) {
  if (userId == null) return;
  approvalBadgeByUser.set(String(userId), Number(count) || 0);
}

export function clearPortalDataCache() {
  studiesByScope.clear();
  approvalsByScope.clear();
  approvalBadgeByUser.clear();
}
