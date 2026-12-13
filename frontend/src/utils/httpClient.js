import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import { clearTokens, getAccessToken, isEmbedSession } from './auth/tokenStorage';
import { EMBED_SESSION_EXPIRED_EVENT } from './auth/embedSession.mjs';

const baseURL = API_BASE_URL || '';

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
export const authHttp = attachBearer(axios.create({ baseURL }));
export const aiHttp = attachBearer(
  axios.create({ baseURL: `${baseURL}/api/v1` }),
);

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
