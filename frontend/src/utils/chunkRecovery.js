const RELOAD_GUARD_KEY = 'xcore.chunk_reload_at';
const RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /Loading chunk \d+ failed/i,
];

export function isChunkLoadError(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || error || '');
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(name) || re.test(message));
}

/**
 * Triggers a single guarded reload to recover from stale hashed chunks after a deploy.
 * Returns true if a reload was triggered, or false if already reloaded recently (prevents loops).
 */
export function attemptChunkReload() {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
    const now = Date.now();
    if (last && now - last < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
  } catch {
    // Proceed with reload if sessionStorage is unavailable.
  }
  window.location.reload();
  return true;
}

export function installVitePreloadErrorHandler() {
  if (typeof window === 'undefined') return;
  window.addEventListener('vite:preloadError', (event) => {
    if (attemptChunkReload()) {
      event.preventDefault();
    }
  });
}
