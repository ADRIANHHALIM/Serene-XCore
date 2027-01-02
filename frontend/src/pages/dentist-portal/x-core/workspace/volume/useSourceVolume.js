import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '../../../../../config/api';
import { getAccessToken } from '../../../../../utils/auth/tokenStorage';
import { createRadiograph } from './radiograph.mjs';
import { createSourceVolume } from './sourceVolume.mjs';

// Holds the last opened scans so going back and forth does not download them again.
const KEEP = 2;
const sourceOrigin = token => token?.startsWith('p_') ? '' : API_BASE_URL;
const cache = new Map();

async function request(url, signal) {
  if (new URL(url, window.location.origin).searchParams.has('share_token')) {
    const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (response.ok) return response;
    throw Object.assign(new Error('Citra tidak tersedia.'), { status: response.status });
  }
  const token = getAccessToken();
  const response = await fetch(url, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (response.ok) return response;
  throw Object.assign(new Error(`Server menjawab ${response.status}.`), { status: response.status });
}

async function receive(response, total, onProgress) {
  const bytes = new Uint8Array(total);
  const reader = response.body.getReader();
  let received = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    if (received + value.length > total) throw new Error('Data volume lebih besar dari yang dilaporkan server.');
    bytes.set(value, received);
    received += value.length;
    onProgress(received);
  }
  if (received !== total) throw new Error('Unduhan volume terputus.');
  return bytes.buffer;
}

async function fetchPicture(studyKey, { seriesUid, instance }, shareToken, signal, onProgress) {
  const query = new URLSearchParams();
  if (shareToken) query.set('share_token', shareToken);
  if (instance?.sop_instance_uid) query.set('sop_instance_uid', instance.sop_instance_uid);
  if (instance) query.set('index', instance.image_index);
  if (Number.isInteger(instance?.frame_index)) query.set('frame', instance.frame_index);
  const response = await request(`${sourceOrigin(shareToken)}/api/v1/x-core/image-source/${encodeURIComponent(studyKey)}/${encodeURIComponent(seriesUid)}?${query}`, signal);
  const info = JSON.parse(response.headers.get('X-Image-Info'));
  const total = info.width * info.height * info.bytesPerPixel;
  const picture = createRadiograph(info, await receive(response, total, (done) => onProgress(done, total)));
  return { ...picture, calibrationKey: info.calibrationKey };
}

/** Which picture of which study a result is about. */
export const sourceKey = (study, image) => `${study?.folderName || study?.id || ''}|${image?.key || ''}`;

/**
 * Loads one entry of `useStudyImages`: a scan, or a radiograph shaped like one. `key` says
 * which one the result is about; without a study or an image there is nothing to load.
 */
export default function useSourceVolume(study, image) {
  const studyKey = study?.folderName || study?.id || '';
  const seriesUid = image?.seriesUid || '';
  const imageKey = image?.key || '';
  const shareToken = study?.shareToken || '';
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null, volume: null, progress: null, error: null });

  useEffect(() => {
    if (!studyKey || !seriesUid) return undefined;
    const key = sourceKey(study, image);
    if (!shareToken && cache.has(key)) {
      // The one used last goes last, so opening a second scan never throws out this one.
      const known = cache.get(key);
      cache.delete(key);
      cache.set(key, known);
      setResult({ key, volume: known, progress: null, error: null });
      return undefined;
    }
    const controller = new AbortController();
    setResult({ key, volume: null, progress: { done: 0, total: 0 }, error: null });
    if (image.flat) {
      // Not kept: its calibration can change, here or on another computer.
      fetchPicture(studyKey, image, shareToken, controller.signal, (done, total) => {
        if (!controller.signal.aborted) setResult((current) => ({ ...current, progress: { done, total } }));
      })
        .then((volume) => { if (!controller.signal.aborted) setResult({ key, volume, progress: null, error: null }); })
        .catch((error) => { if (!controller.signal.aborted) setResult({ key, volume: null, progress: null, error }); });
      return () => controller.abort();
    }
    (async () => {
      const query = new URLSearchParams({ series_uid: seriesUid });
      if (shareToken) query.set('share_token', shareToken);
      const base = `${sourceOrigin(shareToken)}/api/v1/x-core/volume-source/${encodeURIComponent(studyKey)}`;
      const info = await (await request(`${base}?${query}`, controller.signal)).json();
      let lastShown = 0;
      const data = await receive(
        // The range is in the address: stored numbers mean nothing with the range of another copy.
        await request(`${base}/data?${query}&range=${info.valueRange.join('_')}`, controller.signal),
        info.byteLength,
        (done) => {
          if (done - lastShown < info.byteLength / 50 && done < info.byteLength) return;
          lastShown = done;
          setResult((current) => (controller.signal.aborted ? current : { ...current, progress: { done, total: info.byteLength } }));
        },
      );
      const volume = createSourceVolume(info, new Uint16Array(data));
      if (!shareToken && !controller.signal.aborted) cache.set(key, volume);
      while (cache.size > KEEP) cache.delete(cache.keys().next().value);
      setResult({ key, volume, progress: null, error: null });
    })().catch((error) => {
      if (!controller.signal.aborted) setResult({ key, volume: null, progress: null, error });
    });
    return () => controller.abort();
    // `studyKey` and `imageKey` stand for `study` and `image`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, imageKey, seriesUid, shareToken, studyKey]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...result, retry };
}
