const trimSlash = (value) => (value ? value.replace(/\/$/, '') : '');

export const API_BASE_URL = trimSlash(import.meta.env.VITE_API_BASE_URL || '');
export const WS_BASE_URL = trimSlash(import.meta.env.VITE_WS_BASE_URL || '');

// Drop-in compatibility aliases for copied X-Core imaging hooks & utilities.
// In standalone mode, imaging endpoints are served directly by the Rust xcore-server.
export const PY_API_BASE =
  trimSlash(import.meta.env.VITE_XCORE_API_BASE_URL || '') ||
  API_BASE_URL ||
  '/py-api';

export const NODE_API_BASE = API_BASE_URL || '';
