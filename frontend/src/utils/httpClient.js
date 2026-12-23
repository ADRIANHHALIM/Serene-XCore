import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import { clearTokens, getAccessToken, isEmbedSession } from './auth/tokenStorage';
import { EMBED_SESSION_EXPIRED_EVENT } from './auth/embedSession.mjs';

// Every axios caller passes paths relative to the versioned API root. Without the
// prefix the SPA fallback answers 200 with index.html, which hides the mistake.
const baseURL = `${API_BASE_URL || ''}/api/v1`;

function attachBearer(instance) {
  instance.interceptors.request.use((config) => {
    const token = getAccessToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });
  return instance;
}

export const http = attachBearer(axios.create({ baseURL }));
/** The name the dashboard uses for the same client. */
export const aiHttp = http;

http.interceptors.response.use((response) => {
  const contentType = String(response.headers?.['content-type'] || '');
  if (contentType.includes('text/html')) {
    throw new Error(`API mengembalikan halaman HTML untuk ${response.config?.url}. Periksa alamat API.`);
  }
  return response;
});

export function forceLogout(message = 'Your session has expired. Please log in again.') {
  const embedMode = isEmbedSession();
  clearTokens();
  if (typeof window !== 'undefined') {
    if (embedMode) {
      window.dispatchEvent(new CustomEvent(EMBED_SESSION_EXPIRED_EVENT, { detail: { message } }));
      return;
    }
    try {
      sessionStorage.setItem('auth.logout_reason', message);
    } catch {
      // Ignore storage errors
    }
    window.location.href = '/login';
  }
}

export default http;
