const trimSlash = (value) => (value ? value.replace(/\/$/, '') : '');

export const API_BASE_URL = trimSlash(import.meta.env.VITE_API_BASE_URL || '');
export const WS_BASE_URL = trimSlash(import.meta.env.VITE_WS_BASE_URL || '');

// Imaging routes (/image, /volume, /thumbnail, ...) are served by xcore-server on the
// API origin. An empty base means "same origin", which is how the Docker image runs.
export const IMAGING_BASE_URL =
  trimSlash(import.meta.env.VITE_XCORE_API_BASE_URL || '') || API_BASE_URL;
/** The name the dashboard uses for the same address. */
export const PY_API_BASE = IMAGING_BASE_URL;
