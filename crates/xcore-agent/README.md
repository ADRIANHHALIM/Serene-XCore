# X-Core Copilot

This local, single-user setup connects X-Core to ACP agents and DeepSeek. Codex is the default. Additional providers appear as “Belum aktif” until enabled on the server.

## Local startup

To launch Copilot together with XCore, the frontend and reconstruction, run
`XCORE_AGENT_USER_ID=123 bash tools/start-local.sh` from the repository root.
Replace 123 with your local XCore account ID.

Use Node.js 22 or later. Start the Rust backend and install the frontend dependencies first. From this directory, run the following with your own numeric X-Core account ID in place of 123.

```sh
npm ci
XCORE_AGENT_USER_ID=123 ./draf.sh jalan
```

Open http://127.0.0.1:5175 and sign in with the matching X-Core account. The default backend is http://127.0.0.1:8080. Override it with `XCORE_BACKEND_URL`. For an existing Vite setup run `./draf.sh agent` with the same user ID and set `VITE_COPILOT_PROXY=http://127.0.0.1:8787` when starting Vite. Use loopback interfaces only. Do not share the workstation account or expose the proxy publicly.

## Enabling additional providers

Install and sign in to each desired ACP agent on the server before enabling it.

- **Codex** uses the local Codex file login at `$CODEX_HOME/auth.json` (default `~/.codex/auth.json`). The bundled ACP adapter runs in a temporary home with a link to the login and requests a read-only, ephemeral session.
- **Claude** uses the bundled [Claude Agent ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp). Sign in with `claude auth login` in Claude Code. Use the same `CLAUDE_CONFIG_DIR` for login and startup (default `~/.claude`). X-Core requests disabled session persistence and exposes the workstation tools over ACP.
- **Gemini** uses the [Google Antigravity CLI](https://antigravity.google/docs/cli/acp/). Install it separately, run `agy acp --login` and put `agy` on PATH or set `XCORE_AGY_PATH` to its absolute path. X-Core starts `agy acp --sandbox` and exposes workstation tools over a local HTTP endpoint with a per-session token. The CLI manages its own local settings and history.

Restart the agent with a comma-separated list of enabled providers. The first provider is the default. To enable all three ACP agents, run

```sh
XCORE_AGENT_PROVIDERS=codex,claude,gemini XCORE_AGENT_USER_ID=123 ./draf.sh jalan
```

Choose a provider next to AI Copilot in the workstation. The panel requests its models and thinking options when selected. Enabling a provider does not confirm its login. If a connection fails, check that agent’s installation and login, then retry. Conversations stay with the selected provider. X-Core never resends a failed request to a different provider.

The agent receives the question, attachments and any case data or images requested through the tools. Attachments support JPEG and plain text. Subscription usage does not report API costs.

## Enable DeepSeek Flash

Use a synthetic study for verification. Once you select DeepSeek and submit a question, the agent sends the prompt, attachments and requested tool results, including images, directly to [DeepSeek's Messages endpoint](https://api-docs.deepseek.com/guides/anthropic_api/). The server uses the Anthropic SDK for the message format. No Anthropic account is required.

1. Set `DEEPSEEK_API_KEY` in the agent environment or store the key alone in `~/.config/xcore-agent/deepseek.key` with mode `0600`. The environment variable takes precedence.
2. Start the agent with `XCORE_AGENT_PROVIDERS=codex,deepseek XCORE_AGENT_USER_ID=123 ./draf.sh jalan`. Replace 123 with your local user ID. To persist the selection for personal sessions, put `codex,deepseek` on one line in `~/.config/xcore-agent/providers`. An explicit provider list overrides that file. Managed admin sessions still use only Codex.
3. Select **DeepSeek** in AI Copilot. **Flash** accepts images and text. Choose a reasoning level and send a test question. The first request verifies the key with DeepSeek. Model selection alone only checks local configuration.

The agent limits each turn to 24 model requests and keeps the conversation in memory. Usage records count tokens across tool calls. The cost remains unknown because the server has no DeepSeek pricing rule.

## Testing agent behavior

Run `node --test src/*.test.mjs` locally. For an interactive acceptance test, open a real CBCT study and describe a desired result in plain language. For example, ask to see a clearly visible dental structure in three dimensions, with its size and a short draft note for review. Let the model choose the steps. Check the actual viewport, draft objects and report text against the answer. Verify that no proposal becomes permanent without user acceptance. Test comparison only with a second compatible series or examination of the same patient. A successful interaction does not establish clinical accuracy.

## Diagnosing rejected tool calls

Open **Aktivitas** in the Copilot panel and expand **Lihat alasan penolakan**. Each rejected workstation action shows a reason, a code and a call ID. Match the ID with the agent's JSON warning on stderr (`copilot.tool.error`). The warning includes the provider, tool, sequence number within the turn, duration in milliseconds and, when relevant, shape, view and point count. It omits prompts, report text, images and coordinates. Use the local process logs for retention. A rejected action can be followed by a successful retry, so check the subsequent steps before concluding the turn failed.

Open **Laporan** or **Citra & anotasi** to review proposals. Bulk actions only apply to the expanded group where the action was clicked.
