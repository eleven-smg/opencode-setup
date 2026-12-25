# Install on a new PC — click-by-click

This installs the whole OpenCode setup from this repo. Nothing here restarts OpenCode for you or touches an existing tunnel.

## Option A — one prompt

1. Open OpenCode (or another assistant that can run PowerShell).
2. Copy this whole message and send it:

   ```text
   Clone https://github.com/eleven-smg/opencode-setup into a temporary folder, read INSTALL.md and set up OpenCode on this PC using scripts\install.ps1. Ask me for my API keys and whether I want the optional lingling tunnel (default: no tunnel). Put my API keys into scripts\set-keys.ps1 pop-up boxes or pass them as parameters — never print them in chat or logs. Do not restart OpenCode, stop running work, or touch my existing tunnel.
   ```

3. Answer the agent's questions:
   - **API keys** — paste them only into the pop-up key boxes (the agent runs `scripts\set-keys.ps1`) or into the OpenCode app yourself. Never paste keys into the chat.
   - **Tunnel** — say **no** unless you already have a Route64 WireGuard `.conf` and `/56` prefix and want the optional tunnel.
4. When the installer finishes, **close OpenCode completely and open it again** so it loads the config and plugins.
5. Install **Hex** from <https://anoma.ly/hex/windows> if you want the microphone button, and install the **OpenCode Browse** Chrome extension from <https://opencode.ai/browse>.

## Option B — do it yourself in PowerShell

Press **Win**, type **PowerShell**, open **Windows PowerShell** (elevated only if you chose the tunnel and the installer asks for it).

### 1. Download the repo

```powershell
git clone https://github.com/eleven-smg/opencode-setup "$env:TEMP\opencode-setup"
cd "$env:TEMP\opencode-setup"
```

(No Git? Download the ZIP from GitHub → **Code** → **Download ZIP**, unzip it, then open PowerShell inside that folder.)

### 2. Run the installer

**Without the tunnel (default):**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

**With the optional tunnel:**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Tunnel tunnel
```

If you already have your Route64 WireGuard file and routed `/56` prefix, pass them so the installer can register the tunnel (it shows a Windows admin prompt):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Tunnel tunnel -WgConf "C:\Users\YOU\Desktop\wg.conf" -TunnelPrefix "2a11:xxxx:xxxx:xxxx::/56"
```

What the installer does:

| Step | What happens |
| --- | --- |
| Folders | Creates `%USERPROFILE%\.config\opencode\` folders. Existing `opencode.json` / `AGENTS.md` are backed up as `*.bak-setup-<timestamp>`. |
| Config | Writes `opencode.json` with the provider list and MCP servers, with your home path filled in. |
| Agents | Copies `heavy`, `coder`, `quick`, `free` profiles and the setup `AGENTS.md`. |
| Plugins | Copies `router`, `rescue`, `voice` (with prebuilt desktop bundles) to `%USERPROFILE%\.config\opencode\plugins\`. Existing rescue `policies.json` / `options.json` are kept unless you pass `-Force`. |
| Browse | Runs the official installer (`irm https://opencode.ai/browse/install.ps1 \| iex`) if `browse.exe` is missing. |
| REA | Downloads portable Node 24 to `%USERPROFILE%\.local\node24\`, installs `rea-agents@7.0.0`, copies the `reverse-engineer-anything` skill. Your system Node is not changed. |
| Hex check | Reminds you to install Hex if `%APPDATA%\hex` is missing. |
| Tunnel (optional) | Copies the tunnel scripts to `%LOCALAPPDATA%\bin\`, installs `lingling==2.2.0.post1` with pip if needed, applies the patches, and creates the **OpenCode (Tunnel)** desktop shortcut. |

Useful flags: `-SkipBrowse`, `-SkipRea`, `-SkipVoice`, `-Force`, `-NvidiaKey "nvapi-..."`, `-OneAiKey "..."`, `-OpenRouterKey "..."`, `-AgentRouterKey "..."`, `-WgConf "..." -TunnelPrefix "..."`.

### 3. Set your API keys

**Easiest — pop-up boxes:**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\set-keys.ps1
```

Paste each key into its box and click **Save**; click **Skip** for keys you do not have. Leave nothing in chat.

**Or manually** (create the files with Notepad; no extra spaces or newlines):

| Key | How |
| --- | --- |
| **NVIDIA** | Run `.\scripts\login-nvidia.cmd` in a terminal and paste the `nvapi-...` key when asked; **or** in OpenCode open Settings → Integrations/Providers → **Nvidia** → paste key. |
| **One AI API Key** | Save the key to `%USERPROFILE%\.config\opencode\.secrets\oneai-key`. Then in PowerShell run: `[Environment]::SetEnvironmentVariable("ONEAIAPIKEY_API_KEY", (Get-Content "$env:USERPROFILE\.config\opencode\.secrets\oneai-key" -Raw).Trim(), "User")` |
| **OpenRouter** (optional) | Save to `%USERPROFILE%\.config\opencode\.secrets\openrouter-key`. |
| **AgentRouter** (optional) | Save to `%USERPROFILE%\.config\opencode\.secrets\agentrouter-key`. |

Where to get keys: NVIDIA <https://build.nvidia.com> (free, no card), One AI API Key <https://api.oneaiapikey.com>, OpenRouter <https://openrouter.ai/keys>, AgentRouter <https://agentrouter.org>.

### 4. Extra apps for optional features

- **Microphone button (Voice):** download **Hex** from <https://anoma.ly/hex/windows>, install it, open Hex settings and download one English speech model. No account or API key.
- **Real-browser control (Browse):** the installer puts `browse.exe` in `%USERPROFILE%\.local\bin\`. In Chrome install the **OpenCode Browse** extension from <https://opencode.ai/browse> and pair it when prompted (or run `browse install` / `browse pair`).
- **Optional tunnel:** follow [`tunnel/README.md`](tunnel/README.md). You need a Route64 WireGuard `.conf`, its routed `/56` prefix, WireGuard for Windows and Python 3.11+.

### 5. Close and reopen OpenCode

Quit OpenCode completely (all windows and the tray icon), then open it again. Open any chat and check:

- A **Router** pill is in the header, and the **Queue** button is next to the send arrow.
- A **Rescue: ON** pill is in the header; click it to see the switches and pickers.
- A **microphone** button is next to the send arrow (if Hex is installed).
- `/models` lists `nvidia/...` (the five working chat models: Laguna XS 2.1, Nemotron 3.5 Lightning 30B, Nemotron 3 Nano Omni 30B Reasoning, Nemotron 3.5 Super VL 120B, Qwen 4 35B), `oneai/...` and the other providers.
- If you installed the tunnel, launch with the **OpenCode (Tunnel)** desktop shortcut and verify with `opencode-tunnel -Check`.

## If something is missing

| Problem | Fix |
| --- | --- |
| Pills or microphone button do not appear | Close and reopen OpenCode. Make sure the plugin folders exist under `%USERPROFILE%\.config\opencode\plugins\`. |
| NVIDIA models fail with 401/403 | Re-run `scripts\login-nvidia.cmd` (key missing/invalid or expired) or add Nvidia in the app. |
| An NVIDIA model I picked hangs or returns 404 | Checked 2026-12-25: Kimi K3.1 Pro, GLM 5.3 Flash, MiniMax M3.1 Flash, Step 5 Preview and Nemotron 3.5 Bolt E4B gave no response in 45–60 s; Nemotron 3 Ultra 550B returned 404 on the test account; many old entries return 404 or 410. They are shipped disabled. Use one of the five working models listed in README.md; remove `"disabled": true` on an entry in `opencode.json` only if you want to re-test it. |
| `oneai/...` models fail | Make sure `.secrets\oneai-key` has the key and the user env var `ONEAIAPIKEY_API_KEY` is set; reopen OpenCode. |
| No Browse tools | Check `%USERPROFILE%\.local\bin\browse.exe` exists and the Chrome extension is installed. Re-run `irm https://opencode.ai/browse/install.ps1 \| iex`. |
| No REA tools | Check `%USERPROFILE%\.local\node24\node.exe` and `...\node_modules\rea-agents\scripts\rea.mjs` exist. Start a new chat (tool list is captured at session start). |
| Tunnel says no profile | The saved `wg.conf` / prefix were not registered. See `tunnel/README.md` and re-run `lingling-patch.cmd`. |
| Tunnel drops IPv4 APIs | Run `%LOCALAPPDATA%\bin\lingling-patch.cmd` (applies the IPv4 fallback after every lingling update). |

Uninstall: delete the copied plugin folders under `%USERPROFILE%\.config\opencode\plugins\` (and optional `%LOCALAPPDATA%\bin\*lingling*`, tunnel scripts, `%USERPROFILE%\.local\node24\`, `%USERPROFILE%\.local\bin\browse.exe`). Restore any `*.bak-setup-*` backup file if you want your old config back.
