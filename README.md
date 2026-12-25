# OpenCode Setup — one-prompt Windows install

Everything I added to OpenCode Desktop in one repo: the model **Router + Queue button**, **Rescue** automatic recovery, the **Voice** microphone button, **Browse** (agent uses your real Chrome), **REA** reverse-engineering tools, ready-made **agent profiles**, provider configs for **NVIDIA / One AI / OpenRouter / AgentRouter**, and an **optional lingling tunnel**.

No API keys or private WireGuard configs are in this repo. You add your own keys during setup (they stay on your PC in `%USERPROFILE%\.config\opencode\.secrets\`).

## Install in one prompt

Open OpenCode (or any coding agent with shell access) and paste this, replacing the URL only if you forked the repo:

```text
Clone https://github.com/eleven-smg/opencode-setup into a temporary folder, read INSTALL.md and set up OpenCode on this PC using scripts\install.ps1. Ask me for my API keys and whether I want the optional lingling tunnel (default: no tunnel). Do not restart OpenCode, stop running work, or touch my existing tunnel.
```

The agent clones the repo, asks you for your keys and the tunnel choice, runs the installer, and tells you what is left (usually: reopen OpenCode once). Keys are pasted into pop-up boxes via `scripts\set-keys.ps1` — never into chat.

Prefer doing it yourself? Follow **[INSTALL.md](INSTALL.md)** — every step is click-by-click.

## What you get

| Piece | What it does | Where in the app |
| --- | --- | --- |
| **Router** | Splits multi-part requests, sends each kind of work to a suitable model, merges answers; refusal-prone pieces are shredded into neutral pieces and only sensitive pieces go to the uncensored free lane. The classifier reply is checked against a strict JSON plan schema; invalid or partial replies are rejected (never scraped or repaired) and the next classifier is tried. | Router pill in the chat header and bottom bar, `/router on\|off\|status`, `route_task` tool |
| **Queue button** | Queues a message (with all files/images/`@` mentions) until the running answer finishes. **Queue + I'm away** adds a standing note plus an **I'm back** reminder pill; **Send now** steers into the running turn. | Next to the send arrow in the composer |
| **Rescue** | Watches failed turns and automatically switches to the next healthy model (Qwen 4 35B, Nemotron 3.5 Lightning, Laguna XS 2.1, Nano Omni 30B, Super VL 120B, then free lanes), or with switching OFF keeps retrying the chat's own model and asks a rescue chat for help after 3 failures. Per-chat never-switch and never-use-this-model rules. | **Rescue: ON / PAUSED / OWN MODEL** pill in the chat header; click for switches and pickers; `/rescue ...` commands still work |
| **Voice** | Click the microphone, speak, click again — text is typed into the message box for you to review. 100% local offline dictation through Hex (no account, no cloud). Needs Hex installed + one English model. | Small microphone button next to the send arrow |
| **Browse MCP** | Lets the agent open background tabs in your real Chrome/Chromium-family browser, read pages, click, type, take screenshots, record tabs/network, and hand the tab back to you for logins/2FA/payments. | Agent tools (`browse.*` / `tools.browse.*`), plus the OpenCode Browse Chrome extension |
| **REA MCP** | Reverse-engineering MCP + skill: inspect binaries, Electron/ASAR apps, .NET, websites, firmware, APKs, network captures, with runtime instrumentation tools. | Auto-loading `reverse-engineer-anything` skill and `tools.rea.*` (274 tools) |
| **Agent profiles** | Switchable profiles: `heavy` (Nemotron 3 Nano Omni 30B Reasoning), `coder` (DeepSeek V4.1 Flash), `quick` (GLM 5.3 Flash free), `free` (OpenRouter free). | Agent selector or `opencode run --agent <name>` |
| **Providers** | Ready model lists for **NVIDIA** (5 working chat models enabled; dead, stalled and duplicate entries disabled), **One AI API Key** (38 free models incl. uncensored pool), **OpenRouter** (free), **AgentRouter** (optional paid). Keys read from local secret files. | Model picker / `/models` |
| **Optional tunnel** | Runs OpenCode through a Route64 WireGuard tunnel managed by `lingling`, with a background daemon, lane rotation on free-limit errors, and patches for IPv4-only APIs (NVIDIA, One AI). | `OpenCode (Tunnel)` desktop shortcut; check with `opencode-tunnel -Check` |
| **AGENTS.md** | Ready rules for the agent: free-model-first, key handling, browser tab cleanup, feature guide + tour when a build finishes, tunnel troubleshooting. | Applied automatically in every chat |

Full details for each plugin are in its own guide:

- `plugins/router/docs/FEATURE-GUIDE.md` and the double-click tour `plugins/router/docs/tour/onboarding.html`
- `plugins/rescue/README.md` and `plugins/rescue/docs/tour/onboarding.md`
- `plugins/voice/README.md` and `plugins/voice/docs/FEATURE-GUIDE.md`
- `docs/REA.md`
- `tunnel/README.md`
- `scripts/hex-model-indicator.ps1` + `scripts/install-hex-model-indicator.ps1` — optional tray icon and short top-center banner naming the active Hex voice model when Ctrl+Alt+M swaps between Nemotron 3.5 ASR and Parakeet Unified English.

## Optional: Hex active-model indicator

Hex does not show which dictation model Ctrl+Alt+M switched to. To show it:

1. Make sure Hex has both models installed (Nemotron 3.5 ASR and Parakeet Unified English) and that **Labs › Model switch shortcut** is on.
2. In PowerShell, run:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-hex-model-indicator.ps1
   ```
   This copies the watcher to `%LOCALAPPDATA%\HexVoiceIndicator`, adds a Startup shortcut, and starts it hidden. A tray icon stays visible; hovering it names the active model.
3. Press **Ctrl+Alt+M** in Hex. A banner appears at the top of the screen for about 3.5 seconds: green for **Nemotron 3.5 ASR**, blue for **Parakeet Unified English**.
4. To remove it, run the installer with `-Uninstall`, or right-click the tray icon and choose **Exit**.

Change log: `%LOCALAPPDATA%\HexVoiceIndicator\events.log`.

## Two flavors

- **Without the tunnel (default, recommended for most people)** — OpenCode talks to providers directly. NVIDIA, One AI, OpenRouter and Copilot work on a normal connection. Run `scripts\install.ps1` with no extra flag.
- **With the tunnel (optional)** — you need a Route64 account, its WireGuard `.conf`, the routed `/56` prefix, WireGuard for Windows and Python 3.11+. Install with `scripts\install.ps1 -Tunnel tunnel` (plus `-WgConf` and `-TunnelPrefix` if you want the script to register the tunnel). Read `tunnel/README.md` first.

Both flavors get every feature above. The tunnel only changes how network traffic leaves the PC.

## API keys you need

| Key | Needed for | Where to get it | Stored as |
| --- | --- | --- | --- |
| NVIDIA | `nvidia/...` working chat models: Laguna XS 2.1, Nemotron 3.5 Lightning 30B, Nemotron 3 Nano Omni 30B Reasoning, Nemotron 3.5 Super VL 120B, Qwen 4 35B | <https://build.nvidia.com> → Get API Key | OpenCode credential **Nvidia** (via `scripts\login-nvidia.cmd`, app settings, or installer `-NvidiaKey`) |
| One AI API Key | `oneai/...` models (free lane + uncensored pool) | <https://api.oneaiapikey.com> | `.secrets\oneai-key` + user env `ONEAIAPIKEY_API_KEY` |
| OpenRouter | `openrouter/openrouter/free` and the `free` agent | <https://openrouter.ai/keys> | `.secrets\openrouter-key` |
| AgentRouter | optional; `coder` profile on DeepSeek V4.1 Flash | <https://agentrouter.org> | `.secrets\agentrouter-key` |

The installer/`set-keys.ps1` writes these files for you. Please never paste keys into a chat or commit them.

## NVIDIA models (checked live 2026-12-25)

Measured from this PC through the tunnel with both saved NVIDIA keys. Both keys were valid and returned the same 33-model list from `/v1/models`.

| Model (`nvidia/...`) | Reply | Tool call | State |
| --- | --- | --- | --- |
| `laguna-xs-2.1` | 0.41 s | 1.54 s OK | enabled; router classifier and coding/frontend primary |
| `nemotron-3.5-super-vl-120b-a12b` | 1.13 s | 1.78 s OK | enabled; router writing primary |
| `nemotron-3-nano-omni-30b-a3b-reasoning` | 1.34 s | 2.75 s OK | enabled; router reasoning primary and `heavy` agent |
| `nemotron-3.5-lightning-30b-a3b` | 2.19 s | 2.50 s OK | enabled; Rescue fallback and router fallback |
| `qwen/qwen4-35b-a3b` | 5.0 s | 8.44 s OK | enabled; Rescue first fallback |
| `kimi-k3.1-pro`, `glm-5.3-flash`, `minimax-m3.1-flash`, `step-5-preview`, `nemotron-3.5-bolt-e4b` | no response in 45–60 s (both keys, streaming and not) | — | disabled |
| `thinkingmachines/inkling-2-small`, `thinkingmachines/inkling-2-mini` | timed out at 30 s / HTTP 503 safety screening down | — | disabled |
| `nemotron-3-ultra-550b-a55b` | HTTP 404 (function not found for this account) | — | disabled |
| `mistral-large-4-1t-a52b` | HTTP 410 Gone (EOL 2026-12-15) | — | disabled |
| `cosmos-reason2-8b`, `gemma-3-12b-it`, `gemma-3-4b-it`, `starcoder2-15b` | HTTP 404 | — | disabled |

What to know:

- The NVIDIA key is not the problem. A new key from the same NVIDIA account would show the same model access and the same stalls. A key from a **different** NVIDIA account could unlock models that return 404 on this account (Nemotron 3 Ultra 550B), but it would not make the stalled models answer faster.
- Disabled entries stay in `opencode.json` with `"disabled": true`. Remove that line to test a model again later. Duplicate upstream-id copies and non-chat catalog entries are disabled too, so the NVIDIA picker shows only the five working chat models.
- Structured classifier output: the router requires one strict JSON plan and validates it against `ROUTER_SCHEMA`; replies that fail are rejected and the next classifier is tried. The desktop runtime 2.4.3 does not let a plugin attach `response_format` to the stateless classifier request (the NVIDIA API accepts `json_schema` when called directly). Full details are in `plugins/router/docs/FEATURE-GUIDE.md`, section 1.5.

## Requirements

- Windows 10/11 (64-bit).
- OpenCode Desktop 2.4.x installed (`%LOCALAPPDATA%\Programs\ai.opencode.desktop\OpenCode.exe`).
- **Chrome / Edge / Brave / Chromium** for Browse (install the OpenCode Browse extension when prompted).
- **Hex** for the voice microphone button: <https://anoma.ly/hex/windows> (free offline dictation) + one English speech model in Hex settings.
- **Bun** only if you want to rebuild plugin desktop bundles (`bun run build` in a plugin's `gui-src/`); the prebuilt `gui-experimental.cjs` files are included.
- **Python 3.11+** and **WireGuard for Windows** only for the optional tunnel.
- **Node 24** is downloaded as a portable copy under `%USERPROFILE%\.local\node24\` for REA only; your system Node is not touched.

## Manual install (short version)

```powershell
git clone https://github.com/eleven-smg/opencode-setup "$env:TEMP\opencode-setup"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\opencode-setup\scripts\install.ps1"
```

Then run `scripts\set-keys.ps1` (pop-up key boxes) or save individual keys to `%USERPROFILE%\.config\opencode\.secrets\`, install Hex if you want the microphone, and **close and reopen OpenCode once**.

For the tunnel:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\opencode-setup\scripts\install.ps1" -Tunnel tunnel
```

## Update / repair

Re-run the installer with `-Force` to replace plugin files and reset rescue defaults (existing `policies.json` is kept otherwise). Existing config files are backed up next to the originals as `*.bak-setup-<timestamp>`.

## Security notes

- This repo contains **no keys, tokens, passwords, or WireGuard private keys**. The config references `{file:~/.config/opencode/.secrets/...}` paths that are created locally.
- `policies.json` / `options.json` in the repo are blank defaults; your chat-specific rescue rules stay local.
- Third-party tools keep their own licenses: Browse (`anomalyco/browse`, MIT), REA (`morluto/rea`, MIT), lingling (PyPI), Hex (Anoma).
- Review what an agent installs before running it, as with any script from the internet.
