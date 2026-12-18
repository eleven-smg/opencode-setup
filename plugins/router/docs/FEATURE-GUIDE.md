# Model Router + Queue — Feature Guide

Plugin: `~/.config/opencode/plugins/router/`
Last updated: 2026-12-04 (desktop app `2.4.x`, plugin GUI bundle 13.3 kB)

This guide covers everything the plugin adds to the OpenCode desktop app, how to
reach it, and what each control does. Build from the shipped code in
`gui-src/src/gui.tsx` and `index.ts`, and from live screenshots of the app.

---

## 1. Model router

### 1.1 What it does

When the router is ON for a chat and you send a request that has several parts,
a cheap classifier model splits it into separate issues, sends each issue to the
model that suits it, and merges the answers into one reply.

Refusal-prone pieces are never refused outright: they are shredded into smaller
neutral pieces of real work, each gets its own category, and only the pieces
marked sensitive go to the One AI uncensored pool, one at a time.

### 1.2 The on/off switch (red = OFF, green = ON)

Every chat has its own setting, off by default, remembered per chat.

Two switches drive the same setting:

| Where | Look | How to use |
| --- | --- | --- |
| Session header, top right | Pill switch with the words ON or OFF | Click it once to flip this chat |
| Composer bottom bar, left of the send arrow | Small round red/green toggle | Click it once to flip this chat |

There is no global switch: turning it on in one chat leaves every other chat
alone.

### 1.3 Chat commands

| Command | Effect |
| --- | --- |
| `/router on` | Router on for this chat |
| `/router off` | Router off for this chat |
| `/router status` | Prints the chat's state |
| `/router fast` | Same state, quick answers preferred |
| `/router quality` | Same state, best model preferred |
| `/router classifier` | Shows this chat's classifier choice |
| `/router classifier <provider/model>` | Locks one classifier model to this chat |
| `/router classifier auto` | Back to the default classifier chain |

A lock is per chat. If the locked classifier is rate-limited or errors, the
router does **not** swap models: it posts a `Router:` notice in that chat and
returns `blocked: true` so the agent asks you to pick another classifier, go back
to the default chain, or wait for the reset. Locks survive app restarts.

### 1.4 Which model handles which kind of work

| Category | First choice | Fallbacks (in order) |
| --- | --- | --- |
| reasoning | `nvidia/kimi-k3.1-pro` | `glm-5.3-flash`, `opencode/deepseek-v4.1-flash-free`, `nemotron-3-ultra` |
| coding | `nvidia/kimi-k3.1-pro` | `opencode/deepseek-v4.1-flash-free`, `glm-5.3-flash`, `nemotron-3-ultra` |
| frontend | `nvidia/step-5-preview` | `glm-5.3-flash`, `opencode/mimo-v2.6-flash-free`, `minimax-m3.1-flash` |
| analysis | `nvidia/nemotron-3-ultra-550b` | `opencode/deepseek-v4.1-flash-free`, `minimax-m3.1-flash` |
| writing | `nvidia/glm-5.3-flash` | `minimax-m3.1-flash`, `opencode/hy4-flash-free` |
| quick | `opencode/nemotron-3.5-lightning-free` | `flint-40b-free`, `nemotron-3.5-lightning-30b`, `glm-5.3-flash` |
| uncensored | One AI `qwen3.8-27b-uncensored` | the three `dealignai-*-uncensored` models, one at a time |

AgentRouter is never used by the router. The classifier is
`nvidia/glm-5.3-flash`, then `nvidia/minimax-m3.1-flash`, then
`opencode/nemotron-3.5-lightning-free`.

---

## 2. Queue controls (composer)

A `Queue` button with a clock icon sits in the composer's bottom bar, just left
of the router switch and the send arrow. It is visible in every chat.

### 2.1 The menu

| Item | What happens |
| --- | --- |
| **Queue message** | Waits until the running answer finishes, then runs. If the chat is free it starts immediately. |
| **Queue + I'm away** | Same, plus an away note (section 2.3). |
| **Send now** | Interrupts nothing: it steers into the running turn and reaches the model at its next step. |

The button label shows the waiting count, for example `Queue (2)`.

### 2.2 Files, images and `@` mentions are kept

Queueing hands your whole draft to the app's own send button, so the queued
message carries exactly what the composer holds:

- the typed text,
- every `@` mention chip,
- files dropped into the composer,
- pasted or attached images.

This applies to all three menu items. The message is sent by the app itself
(the same action as Enter or Mod+Enter in the composer), so nothing is
re-typed, re-parsed, or stripped.

If the app's send button cannot be reached (for example the composer is in shell
mode), the plugin falls back to sending the text through the API and says so in
the confirmation toast: `Text only: anything attached stayed in the box.` The
draft text is cleared only after the server accepts it.

### 2.3 The away note

`Queue + I'm away` appends a short instruction that tells the agent:

- you cannot answer questions, pick options or approve changes while away;
- it should keep going on everything it can finish safely, pick the reasonable
  option where one is clearly better, and note anything that truly needs you;
- risky or hard-to-undo choices should be left alone and listed;
- when you say "I'm back", it replies with one short list of decisions and
  questions, each with the recommended option and a one-line reason;
- if it finishes early, it posts a short status.

If the box already has text, the note rides along as a small `I'm away`
attachment so your text and mentions are untouched. If the box is empty, the
note itself is typed in and sent.

### 2.4 The "I'm back" reminder

Using `Queue + I'm away` adds a small pill next to the Queue button:

| State | What you see | What it means |
| --- | --- | --- |
| Waiting | Dashed grey pill `Away` or `Away · 2` | The away queue is still running |
| Ready | Green pill with a clickable **I'm back** | The chat is idle and nothing is left in the queue |
| Dismiss | Small `×` inside the green pill | Removes the reminder without sending anything |

One click on **I'm back** sends the message "I'm back" in that chat, which makes
the agent reply with its list of decisions and questions, and removes the pill.

The reminder is stored per chat in the app's local storage, so it survives a
plugin or window reload. It expires by itself after 12 hours.

### 2.5 What the queue does not do

- It does not stop, cancel or interrupt the running turn.
- It does not reorder or delete items already queued: the app's own queue strip
  above the composer does that (hover a queued row).
- The waiting count refreshes every 3 seconds.
- In a subagent's session there is no composer, so there is nothing to queue.

---

## 3. Where things live

| Piece | Path |
| --- | --- |
| Server plugin (router, classifier, commands) | `plugins/router/index.ts` |
| Category model map | `plugins/router/models.ts` |
| GUI source (switches, queue menu, reminder) | `plugins/router/gui-src/src/gui.tsx` |
| Built GUI bundle the app loads | `plugins/router/gui-experimental.cjs` |
| Plugin RPC contract | `plugins/router/rpc.ts` |

Rebuild after editing the GUI source:

```
cd ~/.config/opencode/plugins/router/gui-src
bun run build
copy dist/gui-experimental.cjs ..\gui-experimental.cjs
```

---

## 4. Verification status

| Feature | Status |
| --- | --- |
| Router switch in the header and composer bar | Verified in the running app (screenshots) |
| Queue button rendered in the composer row, left of the router switch | Verified in the running app (screenshots) |
| Queue menu opening and its three items | Implemented with the app's own `Menu` component; the open-click was not exercised end to end |
| Native hand-off keeps text, mentions, files, images | Button targets and the delivery logic were verified against the app's own source (`composer-submit`, `composer-alternate-delivery`, `composer.delivery()`); the end-to-end click was not exercised in this build |
| `I'm back` reminder pill and its states | Not yet exercised in the running app |
| Classifier lock, blocked notice | Verified earlier |

Why the click-through was not run: the app is in active use on this machine, and
automating it needs synthetic mouse and keyboard input plus a real message. The
plugin fails safely if the button cannot be reached (text-only fallback with a
toast, nothing lost from the box), so the risk of a broken send is low, but the
first real use should be watched once.

To check it yourself in 30 seconds, in a scratch chat:

1. Type a message, attach a file with the paperclip, and click `Queue` →
   `Queue message` while an answer is running.
2. The box should empty, the message should appear in the queue strip above the
   composer, and the file chip should travel with it.
3. Repeat with `Queue + I'm away`; a grey `Away` pill appears, then a green
   `I'm back` once the queue drains. Click it and the agent replies with its
   list of decisions.
