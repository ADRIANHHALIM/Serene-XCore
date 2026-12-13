const getDefaultEnv = () => {
  try {
    return import.meta.env || {};
  } catch (_) {
    return {};
  }
};

export function isDeepDentalAiEnabled(env = getDefaultEnv()) {
  const raw = env?.VITE_DEEPDENTAL_PROXY_BASE_URL;
  return typeof raw === 'string' && raw.trim().length > 0;
}

export function isScan3DMeshEnabled(env = getDefaultEnv()) {
  const raw = env?.VITE_ENABLE_3D_MESH;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}
