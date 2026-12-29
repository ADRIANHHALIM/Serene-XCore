import { spawn } from 'node:child_process';
import { accessSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceLoginReady } from './access.mjs';
import { INSTRUCTIONS } from './instructions.mjs';

const binary = fileURLToPath(new URL('../node_modules/.bin/codex-acp', import.meta.url));

// A separate home per process keeps personal plugins, workspace instructions,
// history and MCP servers out of the clinical session. Never copy a login into the repo.
export function launchCodex() {
  const managed = process.env.XCORE_AGENT_ACCESS_FILE;
  const source = managed ? process.env.XCORE_SERVICE_CODEX_HOME : process.env.CODEX_HOME || join(homedir(), '.codex');
  if (managed && !serviceLoginReady(source)) throw new Error('Dedicated service login required');
  const login = resolve(source, 'auth.json');
  accessSync(login);
  const home = mkdtempSync(join(tmpdir(), 'xcore-acp-'));
  const cwd = join(home, 'work');
  const cleanup = () => {
    try { rmSync(join(home, 'auth.json'), { force: true }); } catch {}
    try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  };
  try {
    mkdirSync(cwd);
    symlinkSync(login, join(home, 'auth.json'));
    const child = spawn(binary, [], {
      cwd, stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH, HOME: home, CODEX_HOME: home,
        INITIAL_AGENT_MODE: 'read-only', NO_BROWSER: '1',
        CODEX_CONFIG: JSON.stringify({
          base_instructions: INSTRUCTIONS, web_search: 'disabled',
          features: { shell_tool: false, unified_exec: false, apps: false, multi_agent: false },
        }),
      },
    });
    child.once('close', cleanup);
    return { child, cwd };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export const codex = {
  provider: 'openai',
  launch: launchCodex,
  metadata: { codex: { ephemeral: true } },
  checkCapabilities(caps) {
    if (!caps.sessionCapabilities?._meta?.ephemeral) throw new Error('Ephemeral sessions required');
  },
  checkSession(session) {
    if (session.modes?.currentModeId !== 'read-only') throw new Error('Read-only mode required');
  },
};
