# Rescue — quick tour

No commands needed. Rescue adds a button in the chat header (top right, next to the Router pill).

## 1. Open the Rescue panel

Look at the top right of any chat. Find the pill:

- green **Rescue: ON** — rescue is active and this chat can switch models
- red **Rescue: PAUSED** — rescue is paused everywhere
- amber **Rescue: OWN MODEL** — this chat keeps its own model instead of switching

Click the pill. A **Rescue** panel opens with every control as a switch or picker. Changes apply right away; press **Done** to close.

## 2. Everywhere switches

- **Rescue is active** — turn off to pause rescue in every chat.
- **Automatic model switching** — turn off to stop all model switching everywhere. Every chat then keeps retrying its own model; after 3 failed retries Rescue posts a help request in the rescue chat asking what failed and offering choices (retry, switch, or wait). By default it stops retrying after 5 failures to avoid a loop; a chat marked `retryForever: true` in `policies.json` keeps retrying every ~10 minutes instead (`/rescue status` shows `retry: always (this chat)`). Turn back on to allow automatic switching.
- **Reset** button — clears all cooldowns and the failure count.

## 3. This chat switches

- **This chat can switch models** — turn off to keep this one chat on its own model even when switching is on everywhere. Turn on to allow switching again.
- **Follow everywhere** — appears after changing the setting for this chat; click it to go back to following the global switch.
- **Try one model first** — pick a model to put at the top of this chat's own fallback order, or choose **Normal order** to clear it.
- **Order this chat will use** — read-only line showing the exact fallback order for this chat (with avoided models already removed).
- **Retry now** button — clears this chat's cooldowns and continues on its current model.
- **Switch this chat to** — pick a model to switch this chat to it immediately and continue the work.

## 4. Never switch this chat to

One switch per model: Kimi K3.1 Pro, GLM 5.3 Flash, DeepSeek V4.1 Flash, Nemotron 3 Ultra 550B, MiMo v2.6 Flash, Nemotron 3.5 Lightning, OpenRouter free. Turn a switch on to ban that model for this chat; turn it off to allow it again.

## 5. Default global order

`kimi` → `glm` → `deepseek` → `nemotron` → `mimo` → `lightning` → `openrouter`

## 6. Slash commands still work (optional)

`/rescue status`, `/rescue fallback on|off`, `/rescue hold|off`, `/rescue avoid <model>|off`, `/rescue order <models>|off`, `/rescue retry`, `/rescue use <model>`, `/rescue pause|resume`, `/rescue reset`.

Model short names: `kimi`, `glm`, `deepseek`, `nemotron`, `mimo`, `lightning`, `openrouter`.
