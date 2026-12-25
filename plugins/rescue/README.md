# Rescue — automatic model recovery

Watches for a failed turn and either moves the chat to a healthy model or, when fallback is turned off, keeps retrying the chat's own model and asks the rescue chat for help after 3 failures.
It never reads, blocks or rewrites a prompt you type.

## What it does, in order

1. Listens for `session.execution.failed` (plus compaction and Stop events).
2. Classifies the error: quota, overload, transport, missing model, provider, refusal, stopped, other.
3. Puts the failed model on a cooldown (quota 5 min, overload 5 min, transport 30 s, missing 24 h), doubling it up to 30 min when the same model fails again within half an hour. Only an account-level limit also cools the whole provider; a daily cap cools it until midnight UTC. When another model from the same provider failed within 10 minutes, the whole provider is cooled briefly (2 min for transport, 5 min for quota/overload) **only if no other usable fallback model on that provider is left** - a stalled model does not park the live Qwen 4 35B, Nemotron 3.5 Lightning, Laguna XS 2.1, Nano Omni 30B or Super VL 120B on the same key.
4. Decides whether switching is allowed: global **Fallback** switch, overridden per chat by `/rescue hold`.
5. **Fallback ON:** picks the next healthy model from the chat's order (its own `/rescue order` first, then the global `FALLBACKS` list, minus its `avoid` list), switches with `session.switchModel`, posts one short notice, and sends a Continue after 2 s.
   **Fallback OFF:** keeps the chat on its current model, retries it after the cooldown (up to 5 times, unless the chat has `retryForever: true` in `policies.json`, which keeps retrying every ~10 minutes indefinitely), and sends a help request to the rescue chat after 3 failed retries. The help request asks that chat to diagnose the real cause and put three choices to you: retry the same model, switch to one of the best available models, or keep waiting. It never moves the chat by itself while fallback is off.
6. After 3 failures across chats with no success in between, posts a diagnosis request in the chat set by `reportSessionID` in `options.json`.

## Fallback order

`FALLBACKS` in `core.ts`, checked live on 2026-12-25 from this PC (both saved NVIDIA keys; "Reply with exactly OK" non-streaming, plus a tool-call probe):

| # | Model | State on 2026-12-25 |
| --- | --- | --- |
| 1 | `nvidia/qwen/qwen4-35b-a3b` | live, 5.0 s reply, 8.4 s tool call OK |
| 2 | `nvidia/nemotron-3.5-lightning-30b-a3b` | live, 2.2 s reply, 2.5 s tool call OK |
| 3 | `nvidia/laguna-xs-2.1` | live, 0.4 s reply, 1.5 s tool call OK, fastest classifier |
| 4 | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | live, 1.3 s reply, 2.8 s tool call OK |
| 5 | `nvidia/nemotron-3.5-super-vl-120b-a12b` | live, 1.1 s reply, 1.8 s tool call OK |
| 6 | `opencode/deepseek-v4.1-flash-free` | free lane; per-chat quota wall, 60 min cooldown doubling to 4 h |
| 7 | `opencode/nemotron-3.5-lightning-free` | free lane; per-chat quota wall |
| 8 | `openrouter/openrouter/free` | $0 balance; 50 free requests/day, resets 00:00 UTC |
| 9 | `agentrouter-deepseek/deepseek-v4.1-flash` | funded AgentRouter backstop - the only non-free lane |

Dropped from the default order on 2026-12-25:

- `nvidia/kimi-k3.1-pro`, `nvidia/glm-5.3-flash`, `nvidia/minimax-m3.1-flash`, `nvidia/step-5-preview` and `nvidia/nemotron-3.5-bolt-e4b` gave no response headers within 45-60 s (non-streaming and streaming, on both saved NVIDIA keys). They are disabled in the model picker and out of the fallback order; their short names (`kimi`, `glm`) still resolve so saved `avoid`/`order` rules keep working.
- `nvidia/thinkingmachines/inkling-2-small` timed out at 30 s and `nvidia/thinkingmachines/inkling-2-mini` returned HTTP 503 "content safety screening is temporarily unavailable" on 2026-12-25; both are disabled and out of the order, with short names kept.
- `nvidia/nemotron-3-ultra-550b-a55b` still returns HTTP 404 (function not found for this account); `nvidia/mistral-large-4-1t-a52b` is EOL (HTTP 410). Both were already out; disabled in config now.
- `nvidia/qwen/qwen4-35b-a3b` answered in 5.0 s and stays first; it is now pinned in the NVIDIA config so it no longer depends on auto-discovery.

Short names for commands: `qwen`, `lightning`, `laguna`, `nano`, `supervl`, `inkling`, `inkling-mini`, `glm`, `kimi`, `deepseek`, `lightning-free`, `nemotron`, `mimo`, `openrouter`, `agentrouter`.

## Per-chat rules (`policies.json`)

Stored next to the plugin so they survive a restart. Each chat can have:

- `fallback: false` — this chat never switches away; retries its own model and asks for help after 3 failures.
- `retryForever: true` — with fallback off, keep retrying this chat's own model every ~10 minutes indefinitely instead of stopping after 5 failed retries.
- `avoid: [Ref]` - models this chat must never be moved to. If the chat is already on an avoided model, the next message moves it to the first allowed model before the turn runs.
- `order: [Ref]` - this chat's own preference order, tried before the global list.

Rescue saves `avoid` and `order` as model objects (`{providerID, id}`). On reload it accepts both those saved objects and short names / `provider/model` text, so rules are not lost after a restart or plugin reload.

A missing/disabled model (404) and a hard wall still move even when fallback is off, because waiting cannot fix a model that no longer exists.

## Rescue button (no commands needed)

A **Rescue: ON** pill sits in the chat header, top right, next to the Router pill. Click it to open a panel of switches and pickers:

- **Rescue is active** — on/off switch for automatic recovery in every chat.
- **Automatic model switching** — on/off switch for the global fallback rule (off = every chat retries its own model; after 3 failed retries Rescue asks the rescue chat for help).
- **Reset** — clears cooldowns and the failure count.
- **This chat can switch models** — per-chat on/off override. Off keeps this chat on its own model even when switching is on everywhere. A **Follow everywhere** button appears after changing it so you can return to the global rule.
- **Try one model first** — puts one model at the top of this chat's own fallback order, keeping the rest of your ranking behind it.
- **Rank this chat's models** — every model with a position number and **↑ / ↓** buttons; the top model is tried first and each click saves immediately. With no custom ranking yet, the list starts from the normal global order.
- **Use the normal order again** — **Reset order** removes this chat's custom ranking.
- **Retry now** — clears this chat's cooldowns and continues on its current model.
- **Switch this chat to** — picks a model, switches this chat to it now and continues.
- **Never switch this chat to** — one switch per model; turn on any model to keep this chat away from it.

Every switch saves immediately to `policies.json`. The pill shows **ON** (green), **PAUSED** (red), or **OWN MODEL** (amber, this chat is held on its own model).

## Controls

| Control | Use |
| --- | --- |
| `/rescue status` | Cooldowns, global fallback state, this chat's policy and effective order |
| `/rescue fallback on` / `off` | Global automatic switching; `off` = every chat keeps retrying its own model |
| `/rescue hold` / `/rescue hold off` | This one chat: never switch away / follow the global switch again |
| `/rescue avoid <model>` / `off` | Never move this chat to that model / clear |
| `/rescue order kimi,glm,deepseek` / `off` | This chat's own fallback order / clear |
| `/rescue retry` | Clear this chat's cooldowns and send Continue now |
| `/rescue use <model>` | Switch this chat to that model now and continue |
| `/rescue pause` / `resume` | Stop / start automatic recovery everywhere |
| `/rescue reset` | Clear cooldowns and the failure streak |
| `rescue_control` tool | Same actions, for the agent |

## Limits and safety

- 3 automatic switches per chat **within any 5 minutes**, then it holds to avoid a loop. A chat that fails once every 20 minutes always recovers; a tight failure loop stops. A new message from you re-arms it immediately.
- A failed turn is matched to the model by every id it carries, so NVIDIA's duplicate entry (`kimi-k3.1-pro` and `moonshotai/kimi-k3.1-pro` are the same model) cannot be used as a fake escape.
- Pressing Stop blocks recovery for that chat until you send something.
- A failed compaction is handled separately: it compacts, or starts a clean continuation chat.
- Content-screened histories are compacted/handed off instead of retried blind. After compacting, the chat **stays on the alternative model**, and a clean-continuation handoff also avoids the refusing model. A provider's own screening service being down (HTTP 502/503/504, "content safety screening is temporarily unavailable") is treated as an **overload**, not a refusal: on 2026-12-21 NVIDIA Qwen returned it and the refusal path parked the chat on the walled OpenRouter free lane instead of moving to the next healthy NVIDIA model.
- Only the plugin instance that owns the chat's directory acts.
- `/rescue retry` and `/rescue use <model>` always send Continue, even when the chat was busy earlier; only a real turn that starts after the manual action suppresses the duplicate Continue.
- OpenCode's "Free usage limit reached" is a **per-chat** allowance: it cools the whole OpenCode lane for that chat only, 60 minutes, doubling up to 240 minutes if the chat re-walls within 3 hours.
- A DNS resolution failure (`getaddrinfo ENOTFOUND` / `EAI_AGAIN`) is not model-specific: it cools the whole provider for 2 minutes so the chat moves to another provider instead of trying every NVIDIA sibling that cannot resolve either. Verified on 2026-12-24: a transient lookup failure for `integrate.api.nvidia.com` counted as three chat failures while all NVIDIA models were unreachable; minutes later the same key resolved and answered in 0.7 s. The OpenCode free limit (`Free usage limit reached`) stays a per-chat 60-minute cooldown that doubles on repeats up to 4 hours; it is a real free-tier quota, not a network fault.
- A provider-wide daily cap (OpenRouter `free-models-per-day`, `requires more credits`) cools the whole provider until midnight UTC.
- The report threshold counts **episodes, not retries**: for ordinary provider failures, every failure of the same model within 10 minutes counts once even when the wording changes (NVIDIA 429, queue 503 and "Service temporarily overloaded" are one episode); refusals still dedupe by exact message within 5 minutes.
- A per-model queue limit (NVIDIA `queue max_wait_ms limit reached`, HTTP 429/503) is classified as **overload**, not a quota wall, and cools that model. A header timeout (`Timed out waiting for response headers`) is also **overload**, not transport: the provider accepted the connection but left the model queued, so the model is parked for at least 5 minutes (doubling on repeats) instead of 30 seconds. This was verified on 2026-12-22: NVIDIA `/v1/models` answered in 0.9 s and Nemotron 3.5 Lightning in 9.7 s while Qwen, GLM, Kimi and Step 5 produced no headers for 60 s on the same key. If the same model or a sibling from the same provider failed in the last 10 minutes, the provider as a whole is cooled too (2 min transport / 5 min quota or overload) **only when no other usable fallback model on that provider is left**: on 2026-12-21 Kimi and GLM hung while Qwen, Nemotron Lightning and Inkling answered in 1–3 s on the same key, so cooling NVIDIA would have parked the chats on the exhausted free lanes.
- `HTTP 415 Unsupported Media Type` (`provider.invalid-request`) is not a recoverable fault: the same request (for example an attachment a text-only model cannot read) would be rejected on every retry, so Rescue ignores it and never loops on it — not even on a `retryForever` held chat.
- If every candidate is already cooling, fallback ON still switches to the one that expires soonest.
- A hard wall (daily cap, missing/disabled model) is always acted on, even after the 3-switch budget is spent.

## Tests

`bun test engine.test.ts` - 52 tests, 206 assertions.

Desktop button bundle: `gui-src` builds `gui-experimental.cjs` (Vite + Solid).

Quick click-by-click tour: `docs/tour/onboarding.md`.
