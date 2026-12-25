# OpenCode setup notes

## Providers and models

Configured in `~/.config/opencode/opencode.json`:

- **NVIDIA** — free tier. Add your own NVIDIA key as the **Nvidia** credential (in the OpenCode app, or run `opencode auth login nvidia --method key` in a terminal). Models live under `nvidia/...`. Checked live on 2026-12-25: only five chat models answer reliably — `nvidia/laguna-xs-2.1`, `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/qwen/qwen4-35b-a3b`. Stalled, 404/410 and duplicate catalog entries are marked `"disabled": true` in `opencode.json`. A new key only helps if it belongs to a different NVIDIA account with different model entitlements.
- **One AI API Key** — free lane. Key file: `~/.config/opencode/.secrets/oneai-key` (provider `oneai`). Models live under `oneai/...`. Also set the user environment variable `ONEAIAPIKEY_API_KEY` to the same key.
- **OpenRouter** — free models only. Key file: `~/.config/opencode/.secrets/openrouter-key`.
- **AgentRouter** — optional paid balance. Key file: `~/.config/opencode/.secrets/agentrouter-key`. Headers must include `User-Agent: opencode/0.15.0`.
- **GitHub Copilot** — optional; sign in with the app's GitHub Copilot integration.

Keep keys only in `~/.config/opencode/.secrets/`, referenced with `{file:...}` in `opencode.json`. Never paste keys into chat or logs. Never print full API keys.

## Task profiles (agents)

`~/.config/opencode/agents/*.md` defines switchable profiles:

| Agent | Model | Use for |
| --- | --- | --- |
| `heavy` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | hard reasoning, architecture, debugging (Kimi K3.1 Pro hung past 60 s and is disabled) |
| `coder` | `agentrouter-deepseek/deepseek-v4.1-flash` (or free alternatives) | long coding sessions, tool-heavy work |
| `quick` | `oneai/z-ai-glm-5.3-flash-free` | small edits, lookups, quick answers |
| `free` | `openrouter/openrouter/free` | zero-cost fallback |

## Plugins included

- **router** — splits multi-part requests across suitable models; adds the Router pill, Queue button, Queue + I'm away / I'm back reminder in desktop.
- **rescue** — automatic model recovery with the Rescue pill/dialog, per-chat policies, global fallback on/off, and a help request when fallback is off.
- **voice** — microphone button using local Hex offline dictation; install Hex from `https://anoma.ly/hex/windows` and download one English speech model.

Each plugin has its own README/feature guide under `~/.config/opencode/plugins/<name>/`.

## MCP servers

- **browse** — uses your real Chrome/Chromium-family browser through the OpenCode Browse extension: `%USERPROFILE%\.local\bin\browse.exe mcp`. Install from `https://opencode.ai/browse` (Windows: `irm https://opencode.ai/browse/install.ps1 | iex`) and add the Chrome extension.
- **rea** — reverse-engineering MCP (`rea-agents` on portable Node 24 at `%USERPROFILE%\.local\node24\`). Its skill loads automatically from `~/.agents/skills/reverse-engineer-anything`.

## Browser and cleanup rules

- Use the in-app browser (`browser.*` tools) first; use the user's real Chrome through browse only when a task needs existing logins, credentials, or extensions.
- Close every tab you opened, in either browser, when done. Close the in-app browser view and minimize OpenCode when a task allows it.
- Stop background shells and helper processes you started. Do not leave stray shells running.
- Only close what you created. Record exact tab IDs and PIDs. Never close PowerShell/Windows Terminal windows you did not start — they may host a tunnel.
- Never restart OpenCode or stop running work unless the user asks.

## Cost-saving rules

- Prefer free/available models and the user's configured routines first. Check whether a free option can do the job before suggesting a paid API or model.
- Keep API keys in `~/.config/opencode/.secrets/` and reference them with `{file:...}`. Do not paste keys into chat or logs.
- For images, use a dedicated image model when needed; the Gemini app subscription cannot be used by OpenCode.
- Do not reinstall OpenCode to fix provider connection errors; check the tunnel first.

## When a build or requested scope finishes

After a coding, build, or design task is finished (not for small Q&A or a one-line fix), include:

1. **In chat** — the real feature list from the shipped build: every control, how to reach it, defaults/limits, and dead/unverified controls marked.
2. **In the project** — keep `docs/FEATURE-GUIDE.md` (or existing docs) current and linked from the README.
3. **A guided tour/preview** — for a browser UI, a self-contained `docs/tour/onboarding.html` with real screenshots, numbered callouts, Back/Next navigation, no side effects. For CLI/API tools, `docs/tour/onboarding.md` with numbered steps, exact commands, and expected output.

Report what shipped (files, versions, test counts), then the feature list, then the guide/tour paths. Never document a feature that does not work; mark anything unverified.

## Tunnel troubleshooting (only if the optional tunnel is installed)

The tunnel uses `lingling` over a local Route64 WireGuard tunnel. A background daemon (`lingling-daemon.py`) keeps the tunnel and rotating proxy up on a fixed port so the desktop app works.

- Logs: `%TEMP%\lingling-data\daemon.log`; traffic: `route.log`; lanes: `tunnel.log`.
- `no lingling profile -- run: lingling setup` means `profile.json` / `lingling.conf` were deleted. Recreate with `lingling setup` or restore the saved `wg.conf`, then re-run `lingling-patch.cmd`.
- `lingling-daemon.py` clears lane counters only on reset; it must not delete the saved profile.
- Re-adding 256 lane addresses takes 3–5 minutes; allow up to 10 minutes for startup.
- The daemon and WireGuard service must run elevated; the service is `WireGuardTunnel$lingling`.
- The IPv4 patch is required for IPv4-only APIs (NVIDIA, One AI) to work through the IPv6 tunnel.
- Re-run `lingling-patch.cmd` after every `lingling update` or reinstall, because updates overwrite `proxy.py` and `tunnel.py`.
- Never touch or restart the tunnel while OpenCode is running unless the user asks.
