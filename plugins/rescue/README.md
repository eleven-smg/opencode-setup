# Rescue — automatic model recovery

Watches for a failed turn and either moves the chat to a healthy model or, when fallback is turned off, keeps retrying the chat's own model and asks the rescue chat for help after 3 failures.
It never reads, blocks or rewrites a prompt you type.

## What it does, in order

1. Listens for `session.execution.failed` (plus compaction and Stop events).
2. Classifies the error: quota, overload, transport, missing model, provider, refusal, stopped, other.
3. Puts the failed model on a cooldown (quota 5 min, overload 5 min, transport 30 s, missing 24 h), doubling it up to 30 min when the same model fails again within half an hour. Only an account-level limit also cools the whole provider; a daily cap cools it until midnight UTC. If the same provider has another failure within 10 minutes (the same model repeating or a sibling model failing), the whole provider is cooled briefly (2 min for transport, 5 min for quota/overload) so rescue moves to an independent provider instead of bouncing between models behind the same gateway.
4. Decides whether switching is allowed: global **Fallback** switch, overridden per chat by `/rescue hold`.
5. **Fallback ON:** picks the next healthy model from the chat's order (its own `/rescue order` first, then the global `FALLBACKS` list, minus its `avoid` list), switches with `session.switchModel`, posts one short notice, and sends a Continue after 2 s.
   **Fallback OFF:** keeps the chat on its current model, retries it after the cooldown (up to 5 times, unless the chat has `retryForever: true` in `policies.json`, which keeps retrying every ~10 minutes indefinitely), and sends a help request to the rescue chat after 3 failed retries. The help request asks that chat to diagnose the real cause and put three choices to you: retry the same model, switch to one of the best available models, or keep waiting. It never moves the chat by itself while fallback is off.
6. After 3 failures across chats with no success in between, posts a diagnosis request in the chat set by `reportSessionID` in `options.json`.

## Fallback order

`FALLBACKS` in `core.ts`, ranked by ability to carry a long planned task forward:

1. `nvidia/kimi-k3.1-pro` — first by preference
2. `nvidia/glm-5.3-flash`
3. `opencode/deepseek-v4.1-flash-free`
4. `nvidia/nemotron-3-ultra-550b-a55b`
5. `opencode/mimo-v2.6-flash-free`
6. `opencode/nemotron-3.5-lightning-free`
7. `openrouter/openrouter/free`

Mistral Large 4 was removed after reaching end-of-life on 2026-12-15.

Nemotron 3 Ultra 550B was moved **below** GLM 5.3 Flash and DeepSeek V4.1 Flash after it took over a long planning chat and ended a multi-week plan with an inconclusive, abrupt reply. Being large is not the same as holding a long plan.

Short names for commands: `kimi`, `glm`, `deepseek`, `nemotron`, `mimo`, `lightning`, `openrouter`.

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
- **Try one model first** — puts one model at the top of this chat's own fallback order.
- **Order this chat will use** — shows the real order after avoid rules.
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
- Content-screened histories are compacted/handed off instead of retried blind. After compacting, the chat **stays on the alternative model**, and a clean-continuation handoff also avoids the refusing model.
- Only the plugin instance that owns the chat's directory acts.
- `/rescue retry` and `/rescue use <model>` always send Continue, even when the chat was busy earlier; only a real turn that starts after the manual action suppresses the duplicate Continue.
- OpenCode's "Free usage limit reached" is a **per-chat** allowance: it cools the whole OpenCode lane for that chat only, 60 minutes, doubling up to 240 minutes if the chat re-walls within 3 hours.
- A provider-wide daily cap (OpenRouter `free-models-per-day`, `requires more credits`) cools the whole provider until midnight UTC.
- The report threshold counts **episodes, not retries**: for ordinary provider failures, every failure of the same model within 10 minutes counts once even when the wording changes (NVIDIA 429, queue 503 and "Service temporarily overloaded" are one episode); refusals still dedupe by exact message within 5 minutes.
- A per-model queue limit (NVIDIA `queue max_wait_ms limit reached`, HTTP 429/503) is classified as **overload**, not a quota wall, and cools that model. A header timeout (`Timed out waiting for response headers`) is classified as **transport**. If the same model or a sibling from the same provider failed in the last 10 minutes, the provider as a whole is cooled too (2 min transport / 5 min quota or overload).
- `HTTP 415 Unsupported Media Type` (`provider.invalid-request`) is not a recoverable fault: the same request (for example an attachment a text-only model cannot read) would be rejected on every retry, so Rescue ignores it and never loops on it — not even on a `retryForever` held chat.
- If every candidate is already cooling, fallback ON still switches to the one that expires soonest.
- A hard wall (daily cap, missing/disabled model) is always acted on, even after the 3-switch budget is spent.

## Tests

`bun test engine.test.ts` - 48 tests, 184 assertions.

Desktop button bundle: `gui-src` builds `gui-experimental.cjs` (Vite + Solid).

Quick click-by-click tour: `docs/tour/onboarding.md`.
