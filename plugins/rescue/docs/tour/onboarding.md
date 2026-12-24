# Rescue â€” quick tour

No commands needed. Rescue adds a button in the chat header (top right, next to the Router pill).

## 1. Open the Rescue panel

Look at the top right of any chat. Find the pill:

- green **Rescue: ON** â€” rescue is active and this chat can switch models
- red **Rescue: PAUSED** â€” rescue is paused everywhere
- amber **Rescue: OWN MODEL** â€” this chat keeps its own model instead of switching

Click the pill. A **Rescue** panel opens with every control as a switch or picker. Changes apply right away; press **Done** to close.

## 2. Everywhere switches

- **Rescue is active** â€” turn off to pause rescue in every chat.
- **Automatic model switching** â€” turn off to stop all model switching everywhere. Every chat then keeps retrying its own model; after 3 failed retries Rescue posts a help request in the rescue chat asking what failed and offering choices (retry, switch, or wait). Turn back on to allow automatic switching.
- **Reset** button â€” clears all cooldowns and the failure count.

## 3. This chat switches

- **This chat can switch models** â€” turn off to keep this one chat on its own model even when switching is on everywhere. Turn on to allow switching again.
- **Follow everywhere** â€” appears after changing the setting for this chat; click it to go back to following the global switch.
- **Try one model first** â€” pick a model to put at the top of this chat's own fallback order, keeping the rest of your ranking behind it, or choose **Normal order** to clear it.
- **Rank this chat's models** â€” every model in this chat's list with its position number and **â†‘ / â†“** buttons. Click â†‘ or â†“ to move a model one place; the top model is tried first and each click saves immediately. With no custom ranking yet, the list starts from the normal global order.
- **Use the normal order again** â€” appears once this chat has its own ranking; click **Reset order** to go back to the global list.
- **Retry now** button â€” clears this chat's cooldowns and continues on its current model.
- **Switch this chat to** â€” pick a model to switch this chat to it immediately and continue the work.

## 4. Never switch this chat to

One switch per short name: Qwen 4 35B, Nemotron 3.5 Lightning 30B (NVIDIA), Inkling 2 Small, Inkling 2 Mini, GLM 5.3 Flash, Kimi K3.1 Pro, DeepSeek V4.1 Flash (OpenCode free), Nemotron 3.5 Lightning (OpenCode free), Nemotron 3 Ultra 550B, MiMo v2.6 Flash, OpenRouter free, AgentRouter DeepSeek V4.1 Flash. Turn a switch on to ban that model for this chat; turn it off to allow it again.

## 5. Default global order

`qwen` â†’ `lightning` â†’ `inkling` â†’ `inkling-mini` â†’ `glm` â†’ `kimi` â†’ `deepseek` â†’ `lightning-free` â†’ `openrouter` â†’ `agentrouter`

(Nemotron 3 Ultra 550B returned HTTP 404 on 2026-12-21 and MiMo shares the walled OpenCode free quota, so neither is in the order any more; their switches still work for ban rules.)

A model that accepts the connection but never sends response headers is treated as **overloaded**: Rescue parks it for at least 5 minutes (doubling on repeats) and moves to the next model in this order. On 2026-12-22 NVIDIA's free lane did this for Qwen, GLM, Kimi and Step 5 while Nemotron Lightning kept answering. If a provider's host cannot be looked up at all (getaddrinfo ENOTFOUND), Rescue cools that whole provider for 2 minutes and moves to another provider instead of trying every sibling on the unreachable host.

## 6. Slash commands still work (optional)

`/rescue status`, `/rescue fallback on|off`, `/rescue hold|off`, `/rescue avoid <model>|off`, `/rescue order <models>|off`, `/rescue retry`, `/rescue use <model>`, `/rescue pause|resume`, `/rescue reset`.

Model short names: `qwen`, `lightning`, `inkling`, `inkling-mini`, `glm`, `kimi`, `deepseek`, `lightning-free`, `nemotron`, `mimo`, `openrouter`, `agentrouter`.
