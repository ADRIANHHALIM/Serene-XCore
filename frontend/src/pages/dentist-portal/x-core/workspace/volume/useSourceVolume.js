import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '../../../../../config/api';
import { getAccessToken } from '../../../../../utils/auth/tokenStorage';
import { createSourceVolume } from './sourceVolume.mjs';

// Holds the last opened scans so going back and forth does not download them again.
const KEEP = 2;
const cache = new Map();

async function request(url, signal) {
  const token = getAccessToken();
  const response = await fetch(url, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw new Error(body.error || `Server menjawab ${response.status}.`);
}

async function download(response, total, onProgress) {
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
  return new Uint16Array(bytes.buffer);
}

export default function useSourceVolume(study) {
  const studyKey = study?.folderName || study?.id || '';
  const seriesUid = study?.selectedSeriesUid || '';
  const shareToken = study?.shareToken || '';
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ volume: null, progress: null, error: null });

  useEffect(() => {
    if (!studyKey || !seriesUid) return undefined;
    const key = `${studyKey}|${seriesUid}`;
    if (cache.has(key)) {
      setResult({ volume: cache.get(key), progress: null, error: null });
      return undefined;
    }
    const controller = new AbortController();
    setResult({ volume: null, progress: { done: 0, total: 0 }, error: null });
    (async () => {
      const query = new URLSearchParams({ series_uid: seriesUid });
      if (shareToken) query.set('share_token', shareToken);
      const base = `${API_BASE_URL}/api/v1/x-core/volume-source/${encodeURIComponent(studyKey)}`;
      const info = await (await request(`${base}?${query}`, controller.signal)).json();
      let lastShown = 0;
      const data = await download(
        await request(`${base}/data?${query}`, controller.signal),
        info.byteLength,
        (done) => {
          if (done - lastShown < info.byteLength / 50 && done < info.byteLength) return;
          lastShown = done;
          setResult((current) => (controller.signal.aborted ? current : { ...current, progress: { done, total: info.byteLength } }));
        },
      );
      const volume = createSourceVolume(info, data);
      cache.set(key, volume);
      while (cache.size > KEEP) cache.delete(cache.keys().next().value);
      setResult({ volume, progress: null, error: null });
    })().catch((error) => {
      if (!controller.signal.aborted) setResult({ volume: null, progress: null, error });
    });
    return () => controller.abort();
  }, [attempt, seriesUid, shareToken, studyKey]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...result, retry };
}
