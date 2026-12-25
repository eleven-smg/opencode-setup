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
- **Automatic model switching** — turn off to stop all model switching everywhere. Every chat then keeps retrying its own model; after 3 failed retries Rescue posts a help request in the rescue chat asking what failed and offering choices (retry, switch, or wait). Turn back on to allow automatic switching.
- **Reset** button — clears all cooldowns and the failure count.

## 3. This chat switches

- **This chat can switch models** — turn off to keep this one chat on its own model even when switching is on everywhere. Turn on to allow switching again.
- **Follow everywhere** — appears after changing the setting for this chat; click it to go back to following the global switch.
- **Try one model first** — pick a model to put at the top of this chat's own fallback order, keeping the rest of your ranking behind it, or choose **Normal order** to clear it.
- **Rank this chat's models** — every model in this chat's list with its position number and **↑ / ↓** buttons. Click **↑** or **↓** to move a model one place; the top model is tried first and each click saves immediately. With no custom ranking yet, the list starts from the normal global order.
- **Use the normal order again** — appears once this chat has its own ranking; click **Reset order** to go back to the global list.
- **Retry now** button — clears this chat's cooldowns and continues on its current model.
- **Switch this chat to** — pick a model to switch this chat to it immediately and continue the work.

## 4. Never switch this chat to

One switch per short name: Qwen 4 35B, Nemotron 3.5 Lightning 30B (NVIDIA), Laguna XS 2.1, Nemotron 3 Nano Omni 30B Reasoning, Nemotron 3.5 Super VL 120B, Inkling 2 Small, Inkling 2 Mini, GLM 5.3 Flash, Kimi K3.1 Pro, DeepSeek V4.1 Flash (OpenCode free), Nemotron 3.5 Lightning (OpenCode free), Nemotron 3 Ultra 550B, MiMo v2.6 Flash, OpenRouter free, AgentRouter DeepSeek V4.1 Flash. Turn a switch on to ban that model for this chat; turn it off to allow it again.

## 5. Default global order

`qwen` → `lightning` → `laguna` → `nano` → `supervl` → `deepseek` → `lightning-free` → `openrouter` → `agentrouter`

Checked live on 2026-12-25: the first five answered in 0.4–8.4 s from this PC and all five returned proper tool calls.

Out of the order because they did not answer on 2026-12-25: Kimi K3.1 Pro, GLM 5.3 Flash, MiniMax M3.1 Flash, Step 5 Preview and Nemotron 3.5 Bolt E4B gave no headers within 45–60 s on both saved NVIDIA keys; Inkling 2 Small timed out at 30 s and Inkling 2 Mini returned HTTP 503 ("content safety screening is temporarily unavailable"). Nemotron 3 Ultra 550B returns HTTP 404 on this account and Mistral Large 4 reached end-of-life (HTTP 410). Their switches still work for ban rules and `/rescue order` commands.

If a chat already has its own saved ranking that starts with one of the stalled models (for example `glm`), Rescue still tries that ranking first; the stalled entry is parked after the header timeout and it moves on. Clear the stale ranking with **Reset order** in the panel or `/rescue order off`.

A model that accepts the connection but never sends response headers is treated as **overloaded**: Rescue parks it for at least 5 minutes (doubling on repeats) and moves to the next model in this order. If a provider's host cannot be looked up at all (getaddrinfo ENOTFOUND / EAI_AGAIN), Rescue cools that whole provider for 2 minutes and moves to another provider instead of trying every sibling on the unreachable host.

## 6. Slash commands still work (optional)

`/rescue status`, `/rescue fallback on|off`, `/rescue hold|off`, `/rescue avoid <model>|off`, `/rescue order <models>|off`, `/rescue retry`, `/rescue use <model>`, `/rescue pause|resume`, `/rescue reset`.

Model short names: `qwen`, `lightning`, `laguna`, `nano`, `supervl`, `inkling`, `inkling-mini`, `glm`, `kimi`, `deepseek`, `lightning-free`, `nemotron`, `mimo`, `openrouter`, `agentrouter`.
