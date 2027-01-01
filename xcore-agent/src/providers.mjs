import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codex } from './codex.mjs';
import { deepseek } from './deepseek.mjs';
import { INSTRUCTIONS } from './instructions.mjs';
import { toolsFor } from './tools.mjs';

function launch(binary, args, extraEnv) {
  const cwd = mkdtempSync(join(tmpdir(), 'xcore-work-'));
  const child = spawn(binary, args, {
    cwd, stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, HOME: homedir(), ...extraEnv },
  });
  child.once('close', () => {
    try { rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  });
  return { child, cwd };
}

const claude = {
  provider: 'anthropic',
  effortId: 'effort',
  launch: () => launch(fileURLToPath(new URL('../node_modules/.bin/claude-agent-acp', import.meta.url)), [], {
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }),
  metadata: { claudeCode: { options: {
    systemPrompt: INSTRUCTIONS, persistSession: false, settingSources: [], tools: [],
    allowedTools: toolsFor().map(({ name }) => 'mcp__case__' + name),
    strictMcpConfig: true, promptSuggestions: false,
  } } },
};

const gemini = {
  provider: 'google',
  effortId: 'thought_level',
  transport: 'http',
  launch: () => launch(process.env.XCORE_AGY_PATH || 'agy', ['acp', '--sandbox'], {}),
  instructions: INSTRUCTIONS,
};

// Only probe explicitly enabled providers. Credentials always come from the server.
export const providers = { codex, claude, gemini, deepseek };
export function configuredProviders(value = 'codex') {
  const keys = [...new Set(value.split(',').map(key => key.trim()).filter(Boolean))];
  if (!keys.length || keys.some(key => !Object.hasOwn(providers, key))) throw new Error('Invalid XCORE_AGENT_PROVIDERS');
  return new Map(keys.map(key => [key, providers[key]]));
}
