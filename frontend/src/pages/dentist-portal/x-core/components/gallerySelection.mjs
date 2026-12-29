export function findGalleryStudy(studies, studyId) {
    if (!studyId) return null;
    const key = String(studyId);
    return studies.find(study => String(study.id) === key || study.folderName === key);
}

export function workstationSelection(study, seriesUid, viewMode) {
    if (!Array.isArray(study?.series)) return null;
    const series = seriesUid
        ? study.series.find(item => String(item.series_uid) === String(seriesUid))
        : (study.series.find(item => item.status === 'ready') || study.series[0]);
    if (!series) return null;
    return {
        ...study,
        selectedSeriesUid: series.series_uid,
        selectedSeriesType: series.type,
        classification: series.classification || study.classification,
        ...(viewMode ? { preferredViewerType: viewMode } : {}),
    };
}
