const isRenderable = (series) => series?.type === '2D Image' || series?.type === '3D Volume';

export function pickInitialSeries(seriesList) {
  if (!Array.isArray(seriesList) || seriesList.length === 0) return null;
  return seriesList.find((series) => series.type === '3D Volume') || seriesList[0];
}

/**
 * Combines `GET /x-core/share/{token}` (study header, expiry) with `GET /gallery/{study}`
 * (renderable series) into the read-only study object the viewers expect.
 */
export function buildSharedStudy(payload, gallerySeries, token) {
  const study = payload?.study || {};
  const series = (Array.isArray(gallerySeries) ? gallerySeries : []).filter(isRenderable);
  const initialSeries = pickInitialSeries(series);

  return {
    id: study.id,
    folderName: study.folderName,
    patientName: '',
    originalName: study.originalName || study.description || '',
    modality: study.modality,
    selectedSeriesUid: initialSeries?.series_uid || '',
    selectedSeriesType: initialSeries?.type || '',
    shareToken: token,
    readOnly: true,
    series,
    shareExpiresAt: payload?.expiresAt || null,
  };
}
