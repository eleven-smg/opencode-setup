// Router model map.
// Edit this file to change which model handles which kind of work.
// Rule: best model for the job first. NVIDIA and OpenCode free models are both
// first-class choices (the tunnel keeps rate limits rare). One AI is used ONLY
// for the uncensored pool. AgentRouter is never used.
//
// Checked live on 2026-12-25 from this PC, with both saved NVIDIA keys (Nvidia 2
// active, Nvidia inactive):
// - Working: laguna-xs-2.1 (fastest; 0.4 s reply, 2.5 s schema-valid plan),
//   nemotron-3-nano-omni-30b-a3b-reasoning, nemotron-3.5-super-vl-120b-a12b,
//   nemotron-3.5-lightning-30b-a3b, qwen/qwen4-35b-a3b.
// - No response within 45-60 s (non-streaming and streaming, both keys):
//   kimi-k3.1-pro, glm-5.3-flash, minimax-m3.1-flash, step-5-preview,
//   nemotron-3.5-bolt-e4b.
// - HTTP 404 on this NVIDIA account: nemotron-3-ultra-550b-a55b (and disabled
//   gemma-3-12b-it, gemma-3-4b-it, cosmos-reason2-8b, starcoder2-15b).
// - HTTP 410 Gone (EOL 2026-12-15): mistral-large-4-1t-a52b.
// Only working models are assigned below. Keep the dead/slow ones out of the
// map until they answer again; the rescue plugin has the same measurements.
//
// The `fallbacks` list is tried in order when the primary model errors,
// times out, is rate-limited, or refuses.

export type Ref = { providerID: string; id: string }

// The classifier must be fast, answer strict JSON, and not hang a chat.
// laguna-xs-2.1 returned a schema-valid plan in about 2.5 s.
export const CLASSIFIER: Ref = { providerID: "nvidia", id: "laguna-xs-2.1" }

// Tried in order if the classifier above errors, returns invalid JSON/schema,
// or rate-limits.
export const CLASSIFIERS: Ref[] = [
  CLASSIFIER,
  { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
  { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
]

export const CATEGORIES: Record<string, { model: Ref; fallbacks: Ref[]; label: string }> = {
  reasoning: {
    label: "hard reasoning / architecture / debugging",
    model: { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
    fallbacks: [
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
      { providerID: "nvidia", id: "laguna-xs-2.1" },
    ],
  },
  coding: {
    label: "coding / backend",
    model: { providerID: "nvidia", id: "laguna-xs-2.1" },
    fallbacks: [
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
      { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
    ],
  },
  frontend: {
    label: "frontend / UI / CSS",
    model: { providerID: "nvidia", id: "laguna-xs-2.1" },
    fallbacks: [
      { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
      { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
      { providerID: "opencode", id: "mimo-v2.6-flash-free" },
    ],
  },
  analysis: {
    label: "long analysis / data / large context",
    model: { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
    fallbacks: [
      { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
      { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
      { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
    ],
  },
  writing: {
    label: "writing / docs / copy",
    model: { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
    fallbacks: [
      { providerID: "nvidia", id: "laguna-xs-2.1" },
      { providerID: "opencode", id: "hy4-flash-free" },
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
    ],
  },
  quick: {
    label: "quick / simple edits / lookups",
    model: { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
    fallbacks: [
      { providerID: "opencode", id: "flint-40b-free" },
      { providerID: "nvidia", id: "laguna-xs-2.1" },
      { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
    ],
  },
}

// One AI is only used here: for pieces that are inherently refusal-prone.
export const UNCENSORED: Ref[] = [
  { providerID: "oneai", id: "qwen3.8-27b-uncensored-free" },
  { providerID: "oneai", id: "dealignai-glm-5.3-flash-uncensored-fp8-free" },
  { providerID: "oneai", id: "dealignai-deepseek-v4.1-flash-uncensored-fp8-free" },
  { providerID: "oneai", id: "dealignai-glm-5.3-uncensored-fp8-free" },
]

// Used instead when the user asks for speed. laguna-xs-2.1 is the fastest
// measured NVIDIA model that answered; quick stays on OpenCode's free one.
export const SPEED: Partial<Record<string, Ref>> = {
  reasoning: { providerID: "nvidia", id: "laguna-xs-2.1" },
  coding: { providerID: "nvidia", id: "laguna-xs-2.1" },
  frontend: { providerID: "nvidia", id: "laguna-xs-2.1" },
  analysis: { providerID: "nvidia", id: "laguna-xs-2.1" },
  writing: { providerID: "nvidia", id: "laguna-xs-2.1" },
  quick: { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
}

export const CATEGORY_NAMES = Object.keys(CATEGORIES)

export function fmt(ref: Ref): string {
  return ref.providerID + "/" + ref.id
}

export function assign(category: string, speed: boolean): { model: string; fallbacks: string[] } {
  const entry = CATEGORIES[category] ?? CATEGORIES.coding
  const model = speed && SPEED[category] ? SPEED[category]! : entry.model
  const fallbacks = entry.fallbacks.map(fmt).filter((f) => f !== fmt(model))
  return { model: fmt(model), fallbacks }
}
