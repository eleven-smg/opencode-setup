// Router model map.
// Edit this file to change which model handles which kind of work.
// Rule: best model for the job first. NVIDIA and OpenCode free models are both
// first-class choices (the tunnel keeps rate limits rare). One AI is used ONLY
// for the uncensored pool. AgentRouter is never used.
//
// Fallback ranking matches Rescue: GLM 5.3 Flash and DeepSeek V4.1 Flash free
// carry a long plan better than Nemotron 3 Ultra 550B, so Nemotron sits last
// after Kimi on reasoning and coding instead of taking over a plan.
//
// The `fallbacks` list is tried in order when the primary model errors,
// times out, is rate-limited, or refuses.

export type Ref = { providerID: string; id: string }

export const CLASSIFIER: Ref = { providerID: "nvidia", id: "glm-5.3-flash" }

// Tried in order if the classifier above errors or rate-limits.
export const CLASSIFIERS: Ref[] = [
  CLASSIFIER,
  { providerID: "nvidia", id: "minimax-m3.1-flash" },
  { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
]

export const CATEGORIES: Record<string, { model: Ref; fallbacks: Ref[]; label: string }> = {
  reasoning: {
    label: "hard reasoning / architecture / debugging",
    model: { providerID: "nvidia", id: "kimi-k3.1-pro" },
    fallbacks: [
      { providerID: "nvidia", id: "glm-5.3-flash" },
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" },
    ],
  },
  coding: {
    label: "coding / backend",
    model: { providerID: "nvidia", id: "kimi-k3.1-pro" },
    fallbacks: [
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "nvidia", id: "glm-5.3-flash" },
      { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" },
    ],
  },
  frontend: {
    label: "frontend / UI / CSS",
    model: { providerID: "nvidia", id: "step-5-preview" },
    fallbacks: [
      { providerID: "nvidia", id: "glm-5.3-flash" },
      { providerID: "opencode", id: "mimo-v2.6-flash-free" },
      { providerID: "nvidia", id: "minimax-m3.1-flash" },
    ],
  },
  analysis: {
    label: "long analysis / data / large context",
    model: { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" },
    fallbacks: [
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "nvidia", id: "minimax-m3.1-flash" },
    ],
  },
  writing: {
    label: "writing / docs / copy",
    model: { providerID: "nvidia", id: "glm-5.3-flash" },
    fallbacks: [
      { providerID: "nvidia", id: "minimax-m3.1-flash" },
      { providerID: "opencode", id: "hy4-flash-free" },
    ],
  },
  quick: {
    label: "quick / simple edits / lookups",
    model: { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
    fallbacks: [
      { providerID: "opencode", id: "flint-40b-free" },
      { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
      { providerID: "nvidia", id: "glm-5.3-flash" },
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

// Used instead when the user asks for speed.
export const SPEED: Partial<Record<string, Ref>> = {
  reasoning: { providerID: "nvidia", id: "glm-5.3-flash" },
  coding: { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  frontend: { providerID: "nvidia", id: "minimax-m3.1-flash" },
  analysis: { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  writing: { providerID: "nvidia", id: "glm-5.3-flash" },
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
