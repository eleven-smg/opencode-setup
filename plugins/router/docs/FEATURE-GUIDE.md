# Model Router + Queue — Feature Guide

Plugin: `~/.config/opencode/plugins/router/`
Last updated: 2026-12-25 (desktop app `2.4.x`, router GUI bundle 14,039 bytes)

This guide covers everything the plugin adds to the OpenCode desktop app, how to
reach it, and what each control does. It is built from the shipped code in
`gui-src/src/gui.tsx`, `index.ts`, `models.ts`, and `structured.ts`, from live
screenshots of the app, and from live NVIDIA probes run on 2026-12-25.

---

## 1. Model router

### 1.1 What it does

When the router is ON for a chat and you send a request that has several parts,
a classifier model splits it into separate issues, sends each issue to the model
that suits it, and merges the answers into one reply.

The classifier must return one strict JSON object (`{"issues":[...]}`), and the
router checks it against a fixed plan schema before any work starts. A reply
with prose around the JSON, a code fence, a missing `pieces` field or a wrong
type is rejected — it is never scraped or repaired. The next classifier in the
chain is tried instead. For a locked classifier, a `Router:` notice appears and
the agent asks you what to do.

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

A lock is per chat. If the locked classifier is rate-limited, errors, or returns
JSON that fails the plan schema, the router does **not** swap models: it posts a
`Router:` notice in that chat and returns `blocked: true` so the agent asks you
to pick another classifier, go back to the default chain, or wait for the reset.
Locks survive app restarts.

### 1.4 Which model handles which kind of work

Checked live on 2026-12-25; only models that answered are assigned.

| Category | First choice | Fallbacks (in order) |
| --- | --- | --- |
| reasoning | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | `opencode/deepseek-v4.1-flash-free`, `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/laguna-xs-2.1` |
| coding | `nvidia/laguna-xs-2.1` | `opencode/deepseek-v4.1-flash-free`, `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` |
| frontend | `nvidia/laguna-xs-2.1` | `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3.5-super-vl-120b-a12b`, `opencode/mimo-v2.6-flash-free` |
| analysis | `opencode/deepseek-v4.1-flash-free` | `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `opencode/nemotron-3.5-lightning-free` |
| writing | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `nvidia/laguna-xs-2.1`, `opencode/hy4-flash-free`, `opencode/deepseek-v4.1-flash-free` |
| quick | `opencode/nemotron-3.5-lightning-free` | `opencode/flint-40b-free`, `nvidia/laguna-xs-2.1`, `nvidia/nemotron-3.5-lightning-30b-a3b` |
| uncensored | One AI `qwen3.8-27b-uncensored` | the three `dealignai-*-uncensored` models, one at a time |

`/router fast` (speed mode) sends reasoning, coding, frontend, analysis and
writing to `nvidia/laguna-xs-2.1`; quick stays on
`opencode/nemotron-3.5-lightning-free`.

AgentRouter is never used by the router. The classifier chain is
`nvidia/laguna-xs-2.1` → `opencode/nemotron-3.5-lightning-free` →
`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, tried in that order when the
previous one errors, is rate-limited, or returns invalid JSON.

### 1.5 Structured output: what is enforced and what the runtime cannot do

The guidance from "Stop parsing broken JSON from model responses" is:

- ask the provider for a structured output (`response_format` with a strict
  `json_schema`) instead of hoping the model formats JSON properly;
- never scrape or slice `{...}` out of prose;
- never silently repair broken JSON;
- reject invalid JSON or schema violations and fall back to the next model.

What ships here:

| Part | Status |
| --- | --- |
| Strict prompt for one JSON object matching `ROUTER_SCHEMA` (`issues` only, each issue has `title`, `category`, `detail`, `sensitive`, `pieces`) | In the shipped prompt |
| `parsePlan` validation of the whole reply against `ROUTER_SCHEMA`, including `pieces` required on every issue | Shipped in `structured.ts`; tested |
| Reject invalid JSON / schema violations, record the reason, try the next classifier | Shipped in `index.ts`; tested |
| No prose scraping, no slicing `{...}`, no silent JSON repair | Shipped; tested |
| Locked classifier with invalid reply → `Router:` notice, `blocked: true` | Shipped; tested |
| Attach `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }` to the outbound classifier request | **Not possible in this desktop runtime** — see below |

Why `response_format` is not attached: the classifier runs through the
stateless `experimental.generate.text({ prompt, model })` call. In desktop
runtime 2.4.3 that call has no options parameter (the implementation calls the
provider with only model, prompt and headers), and the other hooks were tested
live: the session `http.request` hook never fires for stateless generation, the
`aisdk.language` hook never fired for these providers, and
`ctx.session.generate` ignores the model we pass and uses the chat's own model.
So the router cannot add `response_format` to the actual classifier request in
this build.

Direct probes against NVIDIA on 2026-12-25 confirmed the API itself accepts
`response_format` with `type: "json_schema"`, `strict: true` (and
`json_object`), returning HTTP 200. If a future OpenCode runtime lets the plugin
pass request options on stateless generation, `structured.ts` already exports
`ROUTER_SCHEMA`, the strict JSON Schema to wrap as
`json_schema: { name: "router_plan", strict: true, schema: ROUTER_SCHEMA }`.
The current workaround is the strict prompt + strict `parsePlan` validation +
classifier fallback/notice.

### 1.6 NVIDIA model availability on 2026-12-25

Measured from this PC through the tunnel (`/v1/chat/completions`, non-streaming
unless noted, "Reply with exactly OK", `max_tokens` 256 for the timing run,
25 s timeout; tool-call probe with a `get_weather` tool; classifier prompt probe
with `max_tokens` 700). Both saved NVIDIA keys (`Nvidia 2` active, `Nvidia`
inactive) were checked: both return HTTP 200 on `/v1/models` with the same 33
models, and the slow models below timed out on both keys (proxy and direct).

| Configured model | Upstream ID | Result | Time | Picker |
| --- | --- | --- | --- | --- |
| `laguna-xs-2.1` | `poolside/laguna-xs-2.1` | HTTP 200, "OK", tool call OK, classifier plan valid | 0.41 s reply; 1.54 s tool call; 2.54 s plan (2.97 s with `json_schema`) | **enabled** |
| `nemotron-3.5-super-vl-120b-a12b` | `nvidia/nemotron-3.5-super-vl-120b-a12b` | HTTP 200, "OK", tool call OK, classifier plan valid | 1.13 s reply; 1.78 s tool call; 7.1–12.7 s plan | **enabled** |
| `nemotron-3-nano-omni-30b-a3b-reasoning` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | HTTP 200, "OK", tool call OK, classifier plan valid | 1.34 s reply; 2.75 s tool call; 7.4–12.7 s plan | **enabled** |
| `nemotron-3.5-lightning-30b-a3b` | `nvidia/nemotron-3.5-lightning-30b-a3b` | HTTP 200, "OK", tool call OK; classifier prompt left empty content at 700 tokens (reasoning used the budget) | 2.19 s reply; 2.50 s tool call | **enabled** |
| `qwen/qwen4-35b-a3b` (auto-discovered, now pinned in config) | `qwen/qwen4-35b-a3b` | HTTP 200, "OK", tool call OK | 5.0–8.4 s reply/tool call | **enabled** |
| `kimi-k3.1-pro` | `moonshotai/kimi-k3.1-pro` | no response; timeout on both keys, streaming and non-streaming | >45 s non-stream, >60 s stream | disabled |
| `glm-5.3-flash` | `z-ai/glm-5.3-flash` | no response; timeout | >45–60 s | disabled |
| `minimax-m3.1-flash` | `minimaxai/minimax-m3.1-flash` | no response; timeout | >45–60 s | disabled |
| `step-5-preview` | `stepfun-ai/step-5-preview` | no response; timeout | >45–60 s | disabled |
| `nemotron-3.5-bolt-e4b` | `nvidia/nemotron-3.5-bolt-e4b` | no response; timeout | >45–60 s | disabled |
| `nemotron-3-ultra-550b-a55b` | `nvidia/nemotron-3-ultra-550b-a55b` | HTTP 404, function not found for this account | 0.63 s | disabled |
| `mistral-large-4-1t-a52b` | `mistralai/mistral-large-4-1t-a52b` | HTTP 410 Gone, EOL 2026-12-15 | 0.55 s | disabled |
| `cosmos-reason2-8b` | `nvidia/cosmos-reason2-8b` | HTTP 404 | 0.26 s | disabled |
| `gemma-3-12b-it` | `google/gemma-3-12b-it` | HTTP 404 | 0.71 s | disabled |
| `gemma-3-4b-it` | `google/gemma-3-4b-it` | HTTP 404 | 0.67 s | disabled |
| `starcoder2-15b` | `bigcode/starcoder2-15b` | HTTP 404 | 0.63 s | disabled |
| `thinkingmachines/inkling-2-small` | `thinkingmachines/inkling-2-small` | no response | timed out at 30 s | disabled |
| `thinkingmachines/inkling-2-mini` | `thinkingmachines/inkling-2-mini` | HTTP 503, "content safety screening is temporarily unavailable" | 19.95 s | disabled |

What this means:

- "All NVIDIA models unresponsive" was really five dead or stalled chat models
  sitting at the top of the picker and the old router/rescue defaults (Kimi
  K3.1 Pro, GLM 5.3 Flash, MiniMax M3.1 Flash, Step 5 Preview, Nemotron 3.5 Bolt
  E4B), plus a 404 model (Nemotron 3 Ultra 550B) and an EOL model (Mistral
  Large 4). The NVIDIA key itself is valid: `/v1/models` answers in about half a
  second with both saved keys.
- A new NVIDIA key from the same account would behave the same. A new key only
  helps if it belongs to a different NVIDIA account with different model
  entitlements (it might unlock the 404 models, not the stalled ones).
- The picker now lists only the five working chat models. All other entries
  (including the duplicate upstream-id copies of dead models and non-chat catalog
  entries such as embeddings, safety guard and translation) are marked
  `"disabled": true` in `opencode.json`. To re-enable one later, remove its
  `"disabled": true` line.
- `heavy` agent profile now uses `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`
  instead of the stalled Kimi K3.1 Pro. Rescue's fallback order also uses only
  the live NVIDIA models (see `plugins/rescue/README.md`).

### 1.7 NVIDIA routing map and rescue order in one line

| Place | Order |
| --- | --- |
| Router classifier | `nvidia/laguna-xs-2.1` → `opencode/nemotron-3.5-lightning-free` → `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` |
| Router categories (`/router quality`) | as in section 1.4 |
| Router speed mode (`/router fast`) | `nvidia/laguna-xs-2.1` for reasoning/coding/frontend/analysis/writing; `opencode/nemotron-3.5-lightning-free` for quick |
| Rescue global fallback order | `nvidia/qwen/qwen4-35b-a3b` → `nvidia/nemotron-3.5-lightning-30b-a3b` → `nvidia/laguna-xs-2.1` → `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` → `nvidia/nemotron-3.5-super-vl-120b-a12b` → `opencode/deepseek-v4.1-flash-free` → `opencode/nemotron-3.5-lightning-free` → `openrouter/openrouter/free` → `agentrouter-deepseek/deepseek-v4.1-flash` |

Note: a chat with its own saved ranking in `policies.json` still tries that
chat's own order first. Several existing chats have older custom orders that
begin with `nvidia/glm-5.3-flash`; that model now times out, so Rescue parks it
after the header timeout and moves on. Clear a stale custom ranking with
`/rescue order off` or the panel's **Reset order** button.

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
| Category model map and classifier chain | `plugins/router/models.ts` |
| Strict plan schema, parser and validation | `plugins/router/structured.ts` |
| Tests (plugin) | `plugins/router/plugin.test.ts` |
| Tests (schema/parser) | `plugins/router/structured.test.ts` |
| GUI source (switches, queue menu, reminder) | `plugins/router/gui-src/src/gui.tsx` |
| Built GUI bundle the app loads | `plugins/router/gui-experimental.cjs` |
| Plugin RPC contract | `plugins/router/rpc.ts` |
| Guided tour (double-click to open) | `plugins/router/docs/tour/onboarding.html` |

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
| Classifier lock, blocked notice | Verified earlier and covered by `plugin.test.ts` |
| Strict JSON plan validation and fallback | Covered by `structured.test.ts` and `plugin.test.ts` (`bun test`: 12 pass, 0 fail) |
| Live classifier probe | `nvidia/laguna-xs-2.1` returned a schema-valid plan for the strengthened prompt in 2.54 s without `json_schema` and 2.97 s with it; invalid JSON from the first classifier falls through to the next in tests |
| `response_format` attached by the app | **Not possible in runtime 2.4.3** (see section 1.5); NVIDIA API accepts it when called directly |
| NVIDIA model table | Measured live 2026-12-25 with both saved keys; see section 1.6 |
| Picker shows only the 5 working NVIDIA chat models | Verified with `opencode models` after the config change |

Why the queue click-through was not run: the app is in active use on this
machine, and automating it needs synthetic mouse and keyboard input plus a real
message. The plugin fails safely if the button cannot be reached (text-only
fallback with a toast, nothing lost from the box), so the risk of a broken send
is low, but the first real use should be watched once.

To check it yourself in 30 seconds, in a scratch chat:

1. Type a message, attach a file with the paperclip, and click `Queue` →
   `Queue message` while an answer is running.
2. The box should empty, the message should appear in the queue strip above the
   composer, and the file chip should travel with it.
3. Repeat with `Queue + I'm away`; a grey `Away` pill appears, then a green
   `I'm back` once the queue drains. Click it and the agent replies with its
   list of decisions.
