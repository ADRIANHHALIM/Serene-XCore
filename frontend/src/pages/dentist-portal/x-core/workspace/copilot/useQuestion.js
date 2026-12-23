import { useCallback, useState } from 'react';
import { t } from '../strings.id.mjs';
import { MOST_BYTES, readFile } from './attach';

const NOTHING = { draft: '', files: [], trouble: null, unsent: false, reading: 0 };

/** The question being written and what goes with it. Closing the panel does not lose it. */
export default function useQuestion() {
  const [mine, setMine] = useState(NOTHING);
  const write = useCallback((draft) => setMine((now) => ({ ...now, draft, unsent: false })), []);
  const attach = useCallback(async (list) => {
    setMine((now) => ({ ...now, reading: now.reading + 1 }));
    const read = await Promise.allSettled([...list].map(readFile));
    // Others may have been added or taken off while these were read.
    setMine((now) => {
      const files = [...now.files, ...read.filter(({ value }) => value).map(({ value }) => value)];
      const fits = files.reduce((sum, { size }) => sum + size, 0) <= MOST_BYTES;
      return { ...now, reading: now.reading - 1, files: fits ? files : now.files, trouble: (!fits && t.copilot.tooLarge) || (read.some(({ reason }) => reason) && t.copilot.unreadable) || null };
    });
  }, []);
  const detach = useCallback((id) => setMine((now) => ({ ...now, files: now.files.filter((file) => file.id !== id) })), []);
  const sent = useCallback(() => setMine((now) => ({ ...NOTHING, reading: now.reading })), []);
  /** What did not arrive is there to be sent again, before anything written since. */
  const giveBack = useCallback((question, files) => setMine((now) => ({ ...now, draft: [question, now.draft].filter(Boolean).join('\n'), files: [...files, ...now.files], unsent: true })), []);
  return { mine, write, attach, detach, sent, giveBack };
}
