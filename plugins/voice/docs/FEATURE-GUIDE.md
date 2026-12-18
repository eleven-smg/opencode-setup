# Voice — feature guide

Version 1.0.0, built 6 December 2026. A microphone button inside OpenCode
Desktop, backed by Hex for fully offline speech-to-text.

The one rule that shapes everything: **the words are put in the message box, not
sent.** You always see them, can fix them, and choose when to press Enter.

---

## 1. The microphone button

| What | What it means | How to use it |
| --- | --- | --- |
| Microphone button | A small round button with a mic icon, just left of the send arrow in the message box | Click once to start talking |
| Recording state | The button turns red and shows a stop square, with a timer beside it | Speak normally, then click the same button to finish |
| Transcribing state | The button goes quiet and the timer turns into `…` | Wait; the text appears in the box by itself |
| Text insertion | The words are added at the cursor, with a space before them if your draft needs one | Read, edit, then press Enter as usual |
| Focus | The message box gets the cursor back after the text lands | Keep typing straight away, or press Enter |
| Timer | `0:07` style, minutes:seconds, while recording | Read it to see how long you have been talking |
| Safety limit | A recording stops by itself at **2 minutes** | Long prompts: record in two goes |
| Hidden without a chat | No button on screens that have no message box | Open a chat first |
| Disabled while busy | The button cannot be clicked while it is starting or transcribing | Wait for it to settle |

## 2. Commands and keyboard shortcuts

| What | Where | How to use it |
| --- | --- | --- |
| `Voice: start or stop dictation` | Command palette | Does exactly what the button does |
| `Voice: cancel the recording without transcribing` | Command palette | Stops listening and throws the clip away |
| Assign your own key | Settings → Shortcuts, section **Prompt** | Both commands are listed there; no key is assigned by default |
| Hex's own hotkey, **Ctrl + Space** | Any app, including OpenCode | Alternative that does not need the button: hold it, speak, release, and Hex types into the focused field |
| **Escape** | While Hex is recording | Hex's own cancel key. Note: the button does not know you pressed it, so click the button once to reset it if it still looks red |

## 3. The offline engine (Hex)

| What | Detail |
| --- | --- |
| App | Hex for Windows, version 3.6.1 at build time. It updates itself |
| Model | Parakeet Unified English, 697.5 MB, plus a 1.2 MB voice-activity detector |
| Language | English only |
| Network | None needed for dictation. No account, no API key |
| Audio files | None. The plugin never writes a clip to disk |
| Clipboard | Never used. `hex dictation stop --print` returns the text directly |
| History | Hex keeps text transcripts for one week (`history_retention: week`), audio is not kept |
| Startup | If Hex is not running, the plugin starts it. This is silent, no window opens |
| After a Hex update | The plugin finds whichever version is running, and copes with an old copy still being open |
| Memory | About 200 MB idle; up to roughly 800 MB while a model is loaded |
| Measured speed on this laptop | Short clip, warm: about 3–6 seconds. First use after idle: up to about 14 seconds while the model loads |

## 4. Limits, and what is deliberately not included

- **Click to start, click to stop.** Not press-and-hold, and not a live
  type-as-you-speak preview.
- **English only.** Other languages would need a different model download.
- **Silence can be misread.** With no speech, Hex usually reports "no speech",
  but once during testing it invented a sentence from background noise. This is
  why the text waits in the box for review and is never sent automatically.
- **No streaming text.** The whole clip is transcribed when you stop.
- **2 minute maximum per clip**, so a forgotten recording cannot hold the
  microphone open forever.
- **The button floats.** OpenCode has no plugin hook inside the composer's
  bottom bar, so the button is positioned over it and follows the send arrow,
  re-measuring every 600 ms. An unusual window layout could move it out of line.
- **One button per window**, shared state. It is a single recorder, not one per
  chat tab.
- **No cloud option, no paid API, no backend server** of our own. That was a
  requirement, not an oversight.

## 5. Troubleshooting

| Symptom | What to do |
| --- | --- |
| No button | Reload OpenCode once (quit and reopen). The plugin loads at window start |
| "Hex is not installed" | Install Hex from `anoma.ly/hex/windows`, download one English model, click again |
| "I didn't catch that" | Nothing was heard. Get closer to the mic, check it is not muted, try again |
| "Voice input failed" with a long message | The toast shows Hex's own error. Read it; usually the mic or a Hex restart |
| Text takes 10+ seconds | First use after a while loads the 699 MB model. The next one is much faster |
| Words from the room, not from you | Delete them in the box. Speak closer to the mic and avoid TV or music behind you |
| Stop using it | Delete `~/.config/opencode/plugins/voice/`, reload OpenCode |

## 6. Verified, and not verified

Checked against the real machine on 6 December 2026:

| Check | Result |
| --- | --- |
| Plugin loaded by OpenCode | Yes — `GET /api/plugin` reports `voice` **active** with `server`, `rpc` and `gui` |
| Window bundle served to the app | Yes — `GET /api/plugin/gui?id=voice` returns the built bundle |
| RPC through the running app | Yes — `POST /api/rpc/voice/dictation` with `start`, `stop`, `cancel` all answered correctly |
| Bad input rejected | Yes — an unknown action returns HTTP 400 |
| Recording without speech | Yes — returns `no-speech`, nothing is inserted |
| Transcription accuracy | Yes — two spoken test clips came back word-perfect, including "engagement rate" and "followers table" |
| Mic present, allowed, not muted | Yes — Realtek array, Windows consent allowed, level 47% |
| Silent startup | Yes — Hex comes up with its window closed |
| Speed measurements | Yes — warm 2.8–5.8 s per short clip, cold about 14 s |
| Faster model tried | Yes — SenseVoice Small (252 MB) was about twice as fast but garbled technical words, so it was removed |
| GPU transcription tried | Yes — Intel HD 620 Vulkan was not faster than CPU, left on automatic |
| **Button visible in your window** | **Not verified** — the window was already open when the plugin was installed, so reload it once |
| **Real voice into the button** | **Not verified** — that needs you to speak; every part up to the button was tested |
| **Text inserted into the message box** | **Not verified** — it uses the documented `composer.insert()` API, but no live click has happened yet |

## 7. Machine settings changed while building this

- Hex restarted and updated from 3.4.0 to **3.6.1** (its own self-update).
- **Start at login: on**, so the button works after a reboot.
- **Release microphone while idle: on**, so the mic is not held open all day.
- Dictation hotkey left at **Ctrl + Space**, cancel key **Escape**.
- Parakeet English kept as the model; the trial SenseVoice model deleted, freeing 241 MB.
- `transcription_device` left on **auto** after the GPU test.
