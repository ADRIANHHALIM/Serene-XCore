import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { http } from '../../../../utils/httpClient';
import { causeOf } from './state/problem.mjs';
import { through } from './volume/align.mjs';
import { dragged, fitSpots } from './volume/through.mjs';
import { refinePicture } from './volume/refine.mjs';
import useSourceVolume, { sourceKey } from './volume/useSourceVolume';
import useAlignment from './useAlignment';
import { loadStudyImages } from './useStudyImages';
import { formatDay, formatNumber, t } from './strings.id.mjs';

const NO_SPOTS = Object.freeze({ here: [], there: [] });
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key, id) => { try { if (id) localStorage.setItem(key, id); else localStorage.removeItem(key); } catch { /* only convenience is lost */ } };
const toMegabytes = (bytes) => formatNumber(bytes / 1048576, 0);

/** Everything of this patient that can stand beside `image`: same kind, scan or radiograph. */
function useExams({ study, image, images, readOnly }) {
  const [found, setFound] = useState({ day: null, exams: [] });
  const { id: studyId, patientId, shareToken } = study;
  const { flat } = image;
  useEffect(() => {
    if (shareToken) return undefined; // a shared link opens one study and nothing else
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const { data } = await http.get('/x-core/studies', { signal });
      const own = data.find(({ id }) => String(id) === String(studyId));
      const patient = own?.patientId ?? patientId;
      const others = patient ? data.filter((other) => String(other.patientId) === String(patient) && String(other.id) !== String(studyId)) : [];
      // One that cannot be read, or is still being converted, is not worth an error here.
      const lists = await Promise.all(others.map((other) => loadStudyImages(other, signal).catch(() => [])));
      if (signal.aborted) return;
      setFound({
        day: own?.studyDate ?? null,
        exams: others.flatMap((other, i) => lists[i].filter((entry) => entry.flat === Boolean(flat)).map((entry) => ({
          id: `${other.id}|${entry.key}`, study: { ...other, readOnly: readOnly || other.xcoreAccessScope !== 'owner' }, image: entry, day: other.studyDate, own: false,
        }))),
      });
    })().catch((error) => { if (!signal.aborted) console.warn('[Banding] Pemeriksaan lain tidak bisa dimuat:', error); });
    return () => controller.abort();
  }, [flat, patientId, readOnly, shareToken, studyId]);

  return useMemo(() => {
    const day = found.day ?? study.studyDate ?? null;
    const siblings = (images || []).filter((entry) => entry.key !== image.key && Boolean(entry.flat) === Boolean(flat))
      .map((entry) => ({ id: `${studyId}|${entry.key}`, study, image: entry, day, own: true }));
    const named = [...found.exams, ...siblings].map((exam) => {
      const date = formatDay(exam.day);
      return { ...exam, date: exam.own ? exam.image.name : [date, exam.day === day && `(${exam.image.name})`].filter(Boolean).join(' ') };
    });
    return { day, exams: named.sort((a, b) => Number(a.own) - Number(b.own) || String(b.day).localeCompare(String(a.day))) };
    // `study` is a new object on every render of the page; its id stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat, found, image.key, images, studyId]);
}

/**
 * A second examination beside the one that is open: which one, whether it is there yet,
 * and how the two lie on each other. Nothing is chosen until somebody asks for it.
 *
 * `exam` is the one on the screen. `attached` stays when the screen shows something else
 * again: the report speaks of it as well.
 */
export default function useComparison({ study, image, images, volume, readOnly }) {
  const { day, exams } = useExams({ study, image, images, readOnly });
  const [chosenId, setChosenId] = useState(null);
  const [shown, setShown] = useState(false);
  const [stacked, setStacked] = useState(false);
  const [hand, setHand] = useState(null); // 'nudge' or 'spots', while the pictures are laid by hand
  const [spots, setSpots] = useState(NO_SPOTS);
  const startRef = useRef(null);
  const exam = exams.find(({ id }) => id === chosenId) || null;

  // Just after another one was chosen, what is there is still about the one before.
  const { key, retry, ...found } = useSourceVolume(exam?.study, exam?.image);
  const { volume: loaded = null, progress = null, error = null } = exam && key === sourceKey(exam.study, exam.image) ? found : {};
  const alignment = useAlignment({ here: volume, there: loaded, id: `${study.id}|${image.key}+${exam?.id}` });
  const { fit, lay, settle } = alignment;

  const rest = useCallback(() => { setHand(null); setSpots(NO_SPOTS); startRef.current = null; }, []);
  const memory = `xcore.workspace.compared.${study.id}|${image.key}`;
  const choose = useCallback((id) => { rest(); setChosenId(id); setShown(true); remember(memory, id); }, [memory, rest]);
  const close = useCallback(() => { rest(); setShown(false); }, [rest]);
  /** Loaded for the report without being put on the screen; `null` leaves it out again. */
  const attach = useCallback((id) => { if (!id) close(); setChosenId(id); remember(memory, id); }, [close, memory]);
  const recalled = useCallback(() => recall(memory), [memory]);
  // The one people mean first: another day, the same kind of picture, the latest.
  const open = useCallback(() => {
    const [best] = [...exams].sort((a, b) => Number(a.own) - Number(b.own) || Number(b.image.modality === image.modality) - Number(a.image.modality === image.modality));
    if (best) choose(best.id);
    return Boolean(best);
  }, [choose, exams, image.modality]);

  const spot = useCallback((side, [x, y]) => setSpots((now) => {
    const other = side === 'here' ? 'there' : 'here';
    // In turns: a second click on the same picture corrects the first one.
    const own = now[side].length > now[other].length ? now[side].slice(0, -1) : now[side];
    return { ...now, [side]: [...own, [x, y, 0]] };
  }), []);
  /** Lays both by spots that are the same: two pairs for photographs, one for scans, which are then only moved. */
  const match = useCallback((mine, theirs) => {
    if (volume.flat) { const found = fitSpots(mine, theirs); if (found) lay(refinePicture(volume, loaded, found), 'spots'); return Boolean(found); }
    const next = dragged(fit, theirs[0], through(fit, mine[0]));
    lay(next);
    settle(next);
    return true;
  }, [fit, lay, loaded, settle, volume]);
  useEffect(() => {
    if (hand !== 'spots' || spots.here.length < 2 || spots.here.length !== spots.there.length) return;
    if (match(spots.here, spots.there)) rest(); else setSpots({ here: spots.here.slice(0, 1), there: spots.there.slice(0, 1) });
  }, [hand, match, rest, spots]);
  const settleNow = useCallback(() => settle(fit), [fit, settle]);

  let waiting = null;
  if (exam && !loaded) waiting = error ? causeOf(error) : (progress?.total && t.compare.loading(toMegabytes(progress.done), toMegabytes(progress.total))) || t.loading.title;
  else if (exam && !fit) waiting = t.compare.aligning;

  let date = exam?.date ?? '';
  let hereDate = exam?.own ? image.name : [formatDay(day), exam && exam.day === day && `(${image.name})`].filter(Boolean).join(' ') || t.compare.thisOne;
  if (exam && date === hereDate) {
    // Same day, same name: the size of a voxel tells two scans apart, words the rest.
    const [mine, theirs] = [volume, loaded].map((scan) => (scan && !scan.flat ? formatNumber(scan.spacing[0], 2) : null));
    if (mine && theirs && mine !== theirs) [hereDate, date] = [mine, theirs].map((mm) => `${formatDay(day)}, voxel ${mm} mm`);
    else hereDate = t.compare.thisOne;
  }
  return {
    ...alignment,
    day, exams, exam: shown ? exam : null, attached: exam, loaded, open, choose, close, attach, recalled, waiting, retry: error ? retry : null,
    active: Boolean(shown && exam),
    date,
    hereDate,
    olderFirst: Boolean(exam && !exam.own && exam.day && day && exam.day < day),
    stacked, setStacked,
    nudging: hand === 'nudge', spotting: hand === 'spots', spots, spot, match,
    takeHand: useCallback((which) => { setSpots(NO_SPOTS); startRef.current = null; setHand((now) => (now === which ? null : which)); }, []),
    rest, startRef, settle: settleNow,
  };
}
