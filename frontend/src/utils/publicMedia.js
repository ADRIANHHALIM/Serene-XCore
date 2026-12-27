const RAW_MEDIA_BASE = (import.meta.env.VITE_PUBLIC_MEDIA_BASE_URL || '').trim().replace(/\/+$/, '');
const RAW_APP_BASE = (import.meta.env.BASE_URL || '/').trim();
const NORMALIZED_APP_BASE = RAW_APP_BASE.endsWith('/') ? RAW_APP_BASE : `${RAW_APP_BASE}/`;

/**
 * Resolves a public marketing/landing asset URL (strictly non-clinical assets).
 * Uses VITE_PUBLIC_MEDIA_BASE_URL when configured; defaults to local static files.
 */
export function publicMediaUrl(relativePath) {
  const clean = String(relativePath || '').replace(/^\/+/, '');
  if (RAW_MEDIA_BASE) {
    return `${RAW_MEDIA_BASE}/${clean}`;
  }
  return `${NORMALIZED_APP_BASE}${clean}`;
}

export function localPublicMediaUrl(relativePath) {
  const clean = String(relativePath || '').replace(/^\/+/, '');
  return `${NORMALIZED_APP_BASE}${clean}`;
}

export function hasExternalMediaBase() {
  return Boolean(RAW_MEDIA_BASE);
}
