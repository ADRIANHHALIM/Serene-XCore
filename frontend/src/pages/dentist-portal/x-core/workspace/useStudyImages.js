import { useEffect, useState } from 'react';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';

const read = async (path, study, signal) => {
  const options = study.shareToken
    ? { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }
    : { signal };
  const patientPath = path.replace(/^\/instances\/([^/]+)\/(.+)$/, '/studies/$1/series/$2/instances');
  const url = study.shareToken?.startsWith('p_')
    ? `/api/v1/x-core${patientPath}?share_token=${encodeURIComponent(study.shareToken)}`
    : buildImagingUrl(path, buildStudyAssetParams(study));
  const response = await fetch(url, options);
  if (!response.ok) throw Object.assign(new Error(`Server menjawab ${response.status}.`), { status: response.status });
  return response.json();
};

/**
 * Everything in a study that can be looked at, one entry per picture and one per scan.
 * A series with several pictures is taken apart, because each has its own measurements.
 */
export async function loadStudyImages(study, signal) {
  const studyKey = study.folderName || study.id;
  const { series } = await read(`/gallery/${studyKey}`, study, signal);
  const entries = await Promise.all(series.filter(({ classification }) => ['2D', '3D'].includes(classification)).map(async (item) => {
    const flat = item.classification === '2D';
    const base = { seriesUid: item.series_uid, flat, name: item.title || item.modality, modality: item.dental_modality, initialSliceIndex: item.initial_slice_index };
    const thumbnail = (params) => buildImagingUrl(flat ? `/image/${studyKey}/${item.series_uid}` : `/thumbnail/${studyKey}/${item.series_uid}`, buildStudyAssetParams(study, params));
    if (!flat || item.slice_count <= 1) return [{ ...base, key: item.series_uid, instance: null, thumbnail: thumbnail() }];
    const { instances } = await read(`/instances/${studyKey}/${item.series_uid}`, study, signal);
    return instances.map((instance, i) => ({
      ...base,
      key: `${item.series_uid}#${instance.source_instance_key}`,
      name: `${base.name} ${i + 1}`,
      instance,
      thumbnail: thumbnail({ sop_instance_uid: instance.sop_instance_uid, index: i, frame: instance.frame_index }),
    }));
  }));
  return entries.flat();
}

/** `null` until known: opening the wrong entry would file measurements under it. */
export default function useStudyImages(study) {
  const [images, setImages] = useState(null);
  const studyKey = study.folderName || study.id;
  const { selectedSeriesUid, shareToken } = study;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setImages(null);
    loadStudyImages(study, signal).then((found) => { if (!signal.aborted) setImages(found); }).catch((error) => {
      if (signal.aborted) return;
      console.warn('[Workspace] Daftar citra tidak bisa dimuat:', error);
      setImages([]);
    });
    return () => controller.abort();
    // `study` is a new object on every render of the page; these fields identify it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyKey, selectedSeriesUid, shareToken]);

  return images;
}
