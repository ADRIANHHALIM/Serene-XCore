const ACCESS_TOKEN_KEY = 'auth.accessToken';
const REFRESH_TOKEN_KEY = 'auth.refreshToken';
const EMBED_MODE_KEY = 'xcore.embed.mode';
const EMBED_TOKEN_KEY = 'xcore.embed.accessToken';

export function isEmbedSession() {
  if (typeof window === 'undefined') return false;
  try {
    return sessionStorage.getItem(EMBED_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function enableEmbedSession(embedToken = '') {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(EMBED_MODE_KEY, 'true');
    if (embedToken) {
      sessionStorage.setItem(EMBED_TOKEN_KEY, embedToken);
    }
  } catch {
    // Ignore storage restriction in sandboxed iframes
  }
}

export function getAccessToken() {
  if (typeof window === 'undefined') return '';
  try {
    if (sessionStorage.getItem(EMBED_MODE_KEY) === 'true') {
      return sessionStorage.getItem(EMBED_TOKEN_KEY) || '';
    }
  } catch {
    // Fall back to localStorage
  }
  return localStorage.getItem(ACCESS_TOKEN_KEY) || '';
}

export function getRefreshToken() {
  if (isEmbedSession()) return '';
  return localStorage.getItem(REFRESH_TOKEN_KEY) || '';
}

export function setTokens({ accessToken, refreshToken }) {
  if (isEmbedSession()) {
    if (accessToken) {
      try {
        sessionStorage.setItem(EMBED_TOKEN_KEY, accessToken);
      } catch {
        // Ignore storage error
      }
    }
    return;
  }
  if (accessToken) localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

export function clearTokens() {
  if (isEmbedSession()) {
    try {
      sessionStorage.removeItem(EMBED_TOKEN_KEY);
    } catch {
      // Ignore storage error
    }
    return;
  }
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}
