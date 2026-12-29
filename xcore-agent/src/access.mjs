import { statSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

const policy = z.strictObject({
  mode: z.enum(['all', 'selected', 'off']),
  ids: z.array(z.number().int().positive()).max(1000),
}).refine(({ mode, ids }) => (mode === 'selected') === (ids.length > 0));

export function localAccess(path) {
  if (!isAbsolute(path)) throw new Error('Use an absolute path for the local Copilot policy');
  // The operator must explicitly provision this file. Missing or invalid policy stops startup.
  let current = policy.parse(JSON.parse(readFileSync(path, 'utf8')));
  return {
    get: () => current,
    allows: id => current.mode === 'all' || (current.mode === 'selected' && current.ids.includes(id)),
    save(value) {
      const next = policy.safeParse(value);
      if (!next.success) return false;
      const temp = path + '.' + randomUUID();
      writeFileSync(temp, JSON.stringify(next.data), { mode: 0o600, flag: 'wx' });
      renameSync(temp, path);
      current = next.data;
      return true;
    },
  };
}

// Managed sessions must never inherit the operator's default Codex login.
export function serviceLoginReady(home) {
  if (!home || !isAbsolute(home)) return false;
  try {
    const file = statSync(join(home, 'auth.json'));
    if (!file.isFile() || file.nlink !== 1) return false;
    for (const dir of [join(homedir(), '.codex'), process.env.CODEX_HOME].filter(Boolean)) {
      const personal = statSync(join(dir, 'auth.json'), { throwIfNoEntry: false });
      if (personal && file.dev === personal.dev && file.ino === personal.ino) return false;
    }
    return true;
  } catch { return false; }
}
