# Voice â€” a microphone button for OpenCode Desktop

Click a small microphone next to the send arrow, speak, click again. Your words
are typed into the message box for you to read and edit. Nothing is sent until
you press Enter.

Everything runs on this PC. No account, no API key, no audio upload, no cloud
bill. The heavy lifting is done by **Hex**, the free offline dictation app that
was already installed on this machine, through its command line â€” so this plugin
adds **zero megabytes** of model and **zero audio files** of its own.

- Read the feature guide: [docs/FEATURE-GUIDE.md](docs/FEATURE-GUIDE.md)

## Where things live

| What | Path |
| --- | --- |
| Source of this plugin | `plugins/voice/` (this repo) |
| Installed, loaded by OpenCode | `%USERPROFILE%\.config\opencode\plugins\voice\` |
| Hex, the offline speech engine | `%APPDATA%\hex\versions\<version>\hex.exe` |
| Speech model, Parakeet English | `%LOCALAPPDATA%\hex\models\` (about 699 MB) |

## Files

| File | Runs in | Purpose |
| --- | --- | --- |
| `index.ts` | OpenCode server | Registers the `voice` RPC |
| `rpc.ts` | both | The one method, `dictation`, and its reply shape |
| `engine.ts` | OpenCode server | Finds Hex, starts it when needed, starts/stops/cancels a dictation, returns text |
| `gui-src/src/gui.tsx` | OpenCode window | The microphone button, the timer, the two commands, text insertion |
| `tools/selftest.ts` | command line | Server-half test without the app |
| `gui-src/` | build only | Source for the window bundle; `bun run build` writes `dist/gui-experimental.cjs` |
| `gui-experimental.cjs` | OpenCode window | The built window bundle loaded by the app |

## How it works

1. The button calls `voice.dictation` with `start`.
2. The server runs `hex dictation start` (and `hex start` first if Hex is not
   running). Hex owns the microphone and records.
3. A second click calls `stop`; the server runs `hex dictation stop --print`,
   so Hex prints the transcript instead of pasting it into whichever window has
   focus. **The text never touches the clipboard and never goes near another app.**
4. The window inserts that text into the composer with `composer.insert()` and
   focuses the box. It does not submit.

No audio is decoded, resampled, base64-encoded or written to disk by this
plugin, and no microphone permission is needed inside the Electron window,
because Hex does the recording.

## Rebuild after an edit

Install dependencies and build once inside `gui-src`:

```powershell
cd gui-src
bun install
bun run build
```

Copy `gui-src\dist\gui-experimental.cjs` over `gui-experimental.cjs` in the plugin
folder (`%USERPROFILE%\.config\opencode\plugins\voice\`). The prebuilt bundle is
already included, so normal installs do not need Bun.

`gui-src/node_modules` is a junction to the router plugin's dependencies, so
nothing needs to be downloaded to build. If it is missing, run:

```powershell
New-Item -ItemType Junction -Path "gui-src\node_modules" -Target "$env:USERPROFILE\.config\opencode\plugins\router\gui-src\node_modules"
```

## Requirements

- OpenCode Desktop 2.4.x (the plugin API is experimental and can change).
- Hex for Windows, with one English speech model downloaded.
- A microphone that Windows can use.

## Uninstall

Delete `%USERPROFILE%\.config\opencode\plugins\voice\` and reload OpenCode.
Hex itself can be quit with `hex quit`, and "start at login" can be turned off in
its settings. Uninstalling Hex is optional and separate.

