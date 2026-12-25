export type Ref = { providerID: string; id: string }

export type Failure = {
  kind: "quota" | "overload" | "transport" | "missing" | "provider" | "refusal" | "stopped" | "other"
  recoverable: boolean
  message: string
  retryAfterMs: number
}

// Ranked by capability at carrying a long, already-planned task forward, not by
// parameter count and not by which lane has a quota wall.
//
// 2026-12-25 re-check from this PC with both saved NVIDIA keys: Qwen 35B
// answered in 5 s, Nemotron 3.5 Lightning 30B, Laguna XS 2.1, Nano Omni 30B
// Reasoning and Super VL 120B all answered. Kimi K3.1 Pro, GLM 5.3 Flash,
// MiniMax M3.1 Flash, Step 5 Preview and Nemotron 3.5 Bolt E4B gave no headers
// within 45-60 s (streaming and non-streaming, both keys); Inkling 2 small
// timed out at 30 s and Inkling 2 mini returned 503 "content safety screening
// is temporarily unavailable". Nemotron 3 Ultra 550B still returns HTTP 404
// (function not found on this account) and Mistral Large 4 is EOL.
//
// Only the models that answered live are in the fallback order. The old
// Kimi/GLM/Inkling short names still resolve for saved avoid/order rules and
// `/rescue order`; add them there by hand if they answer again. Walled daily
// lanes come after the live NVIDIA models and the funded AgentRouter DeepSeek
// lane is the last resort.
export const FALLBACKS: Ref[] = [
  { providerID: "nvidia", id: "qwen/qwen4-35b-a3b" },
  { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
  { providerID: "nvidia", id: "laguna-xs-2.1" },
  { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
  { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
  { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
  { providerID: "openrouter", id: "openrouter/free" },
  { providerID: "agentrouter-deepseek", id: "deepseek-v4.1-flash" },
]

// Short names for /rescue commands, so a chat can be ordered without typing a
// provider prefix. `lightning` is NVIDIA's live Nemotron 3.5 Lightning 30B;
// `lightning-free` is OpenCode's free one. Kimi, GLM, Inkling and Nemotron 3
// Ultra are kept so existing avoid/order rules keep working, even though they
// are not in the default fallback order.
export const SHORT_NAMES: Record<string, Ref> = {
  qwen: { providerID: "nvidia", id: "qwen/qwen4-35b-a3b" },
  lightning: { providerID: "nvidia", id: "nemotron-3.5-lightning-30b-a3b" },
  laguna: { providerID: "nvidia", id: "laguna-xs-2.1" },
  nano: { providerID: "nvidia", id: "nemotron-3-nano-omni-30b-a3b-reasoning" },
  supervl: { providerID: "nvidia", id: "nemotron-3.5-super-vl-120b-a12b" },
  inkling: { providerID: "nvidia", id: "thinkingmachines/inkling-2-small" },
  "inkling-mini": { providerID: "nvidia", id: "thinkingmachines/inkling-2-mini" },
  glm: { providerID: "nvidia", id: "glm-5.3-flash" },
  kimi: { providerID: "nvidia", id: "kimi-k3.1-pro" },
  deepseek: { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  "lightning-free": { providerID: "opencode", id: "nemotron-3.5-lightning-free" },
  nemotron: { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" },
  mimo: { providerID: "opencode", id: "mimo-v2.6-flash-free" },
  openrouter: { providerID: "openrouter", id: "openrouter/free" },
  agentrouter: { providerID: "agentrouter-deepseek", id: "deepseek-v4.1-flash" },
}

// A per-chat override, stored in policies.json:
//   fallback - true = allowed to switch this chat to another model on failure;
//              false = never hand this chat away, keep retrying its own model.
//              undefined = follow the global switch.
//   avoid    - models this chat must never move to.
//   order    - this chat's own preference order, tried before the global list.
//   retryForever - when fallback is off, never stop retrying this chat's own model
//                  after 5 failed retries.
export type ChatPolicy = {
  fallback?: boolean
  /** Legacy spelling from the first build: true meant fallback is off. */
  hold?: boolean
  avoid?: Ref[]
  order?: Ref[]
  retryForever?: boolean
}

export function resolveRef(text: string): Ref | null {
  const raw = String(text ?? "").trim().toLowerCase().replace(/^["']|["']$/g, "")
  if (!raw) return null
  if (SHORT_NAMES[raw]) return SHORT_NAMES[raw]
  // Recognise the fallback list plus every short-name target, so a model moved
  // out of the fallback order (Nemotron 3 Ultra returns HTTP 404) still resolves
  // in saved avoid/order rules and /rescue commands instead of being dropped.
  const known: Ref[] = [...FALLBACKS]
  for (const ref of Object.values(SHORT_NAMES)) {
    if (!known.some((item) => fmt(item) === fmt(ref))) known.push(ref)
  }
  const direct = known.find((ref) => fmt(ref).toLowerCase() === raw)
  if (direct) return direct
  const byId = known.find((ref) => ref.id.toLowerCase() === raw || ref.id.toLowerCase().endsWith("/" + raw))
  if (byId) return byId
  const byPart = known.find((ref) => fmt(ref).toLowerCase().includes(raw) || ref.id.toLowerCase().includes(raw))
  if (byPart) return byPart
  const alias = Object.keys(SHORT_NAMES).find((name) => name.startsWith(raw))
  return alias ? SHORT_NAMES[alias] : null
}

// The order this chat will actually try: its own list first, then the global
// list with anything the chat avoids removed.
export function candidatesFor(policy?: ChatPolicy): Ref[] {
  const avoid = new Set((policy?.avoid ?? []).map(fmt))
  const seen = new Set<string>()
  const out: Ref[] = []
  for (const ref of [...(policy?.order ?? []), ...FALLBACKS]) {
    const key = fmt(ref)
    if (seen.has(key) || avoid.has(key)) continue
    seen.add(key)
    out.push(ref)
  }
  return out
}

export function fmt(ref: Ref): string {
  return ref.providerID + "/" + ref.id
}

export function classifyError(error: any): Failure {
  const message = String(error?.message ?? error ?? "Unknown provider error")
  const type = String(error?.type ?? "").toLowerCase()
  const text = (type + " " + message).toLowerCase()
  const status = Number(error?.status ?? 0)
  const retryAfterMs = Math.max(0, Number(error?.retryAfterMs ?? 0) || 0)

  if (/interrupt|abort|cancel|stopped by user|user.stop/.test(text)) {
    return { kind: "stopped", recoverable: false, message, retryAfterMs }
  }
  // A provider whose content-screening service is down answers 503 "content
  // safety screening is temporarily unavailable". That is an outage, not a
  // rejection of the prompt: on 2026-12-21 NVIDIA's Qwen returned it and the
  // refusal branch compacted the history onto the walled OpenRouter free lane
  // instead of switching to the next healthy model.
  const screeningDown =
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /temporarily unavailable|service unavailable|overloaded/.test(text)
  if (
    (!screeningDown &&
      /content safety|content.filter|content_filter|safety screening|content policy|usage policy|policy violation/.test(
        text,
      )) ||
    error?.finish === "content-filter"
  ) {
    return { kind: "refusal", recoverable: false, message, retryAfterMs }
  }
  // HTTP 415 means the provider rejected the request's content itself (for
  // example an attachment a text-only model cannot read). The same request
  // fails the same way on every retry, so it is not a recoverable fault and
  // must not be looped on a held chat.
  if (status === 415 || /unsupported media type/.test(text)) {
    return { kind: "other", recoverable: false, message, retryAfterMs }
  }
  // NVIDIA's NIM router queue timeout is capacity saturation, not an account
  // quota. It contains "limit reached", so it must be matched before the quota
  // check or it is misreported as a quota wall.
  if (/queue max_wait_ms|router policy class|queue wait/.test(text)) {
    return { kind: "overload", recoverable: true, message, retryAfterMs }
  }
  // A request that never produces response headers has not failed at the
  // socket: the provider accepted the connection and left the model queued.
  // NVIDIA's free lane did exactly that on 2026-12-22: /v1/models answered in
  // 0.9 s and Nemotron 3.5 Lightning answered in 9.7 s while Qwen, GLM, Kimi
  // and Step 5 sat past 60 s with no headers on the same key. Classifying it
  // as transport gave a 30-second cooldown, so the next turn went straight
  // back into another multi-minute wait. Capacity saturation gets the 5-minute
  // overload cooldown, which doubles when the same model stalls again.
  if (/timed out waiting for response headers|response headers timed out|headers timeout/.test(text)) {
    return { kind: "overload", recoverable: true, message, retryAfterMs }
  }
  if (
    status === 429 ||
    status === 402 ||
    /quota|rate.?limit|free usage limit|too many requests|usage limit|limit reached|requires more credits|can only afford|quotaexceeded|insufficient credit|payment required/.test(text)
  ) {
    return { kind: "quota", recoverable: true, message, retryAfterMs }
  }
  if (
    status === 404 ||
    /model.*not found|404 page not found|no such model|model unavailable|not available for account|not found for account/.test(text)
  ) {
    return { kind: "missing", recoverable: true, message, retryAfterMs }
  }
  if (/econnreset|econnrefused|etimedout|timed out|timeout|socket|dead connection|network|transport|fetch failed|connection.*closed|unable to connect/.test(text)) {
    return { kind: "transport", recoverable: true, message, retryAfterMs }
  }
  if (status === 502 || status === 503 || status === 504 || /overload|temporarily unavailable|service unavailable|provider.internal/.test(text)) {
    return { kind: "overload", recoverable: true, message, retryAfterMs }
  }
  if (type.startsWith("provider") || /provider request failed|provider error/.test(text)) {
    return { kind: "provider", recoverable: true, message, retryAfterMs }
  }
  return { kind: "other", recoverable: false, message, retryAfterMs }
}

// A model can be listed under more than one local id for the same upstream
// model (NVIDIA exposes both `kimi-k3.1-pro` and `moonshotai/kimi-k3.1-pro`).
// Compare every id a model carries, not just one, or a cooldown set on one id
// never applies to the other and rescue "switches" to the same model.
function identities(model: any): string[] {
  if (!model) return []
  return [model.id, model.modelID].filter((value): value is string => typeof value === "string" && value.length > 0)
}

function sameModel(a: any, b: any): boolean {
  if (!a || !b || a.providerID !== b.providerID) return false
  const left = new Set(identities(a))
  return identities(b).some((id) => left.has(id))
}

// All ids that refer to the same upstream model as `current`, following the
// model list so an alias entry brings its siblings with it.
function aliasSet(current: Ref, available: any[]): Set<string> {
  const ids = new Set(identities(current))
  let grew = true
  while (grew) {
    grew = false
    for (const model of available) {
      if (model.providerID !== current.providerID) continue
      const own = identities(model)
      if (!own.some((id) => ids.has(id))) continue
      for (const id of own) {
        if (!ids.has(id)) {
          ids.add(id)
          grew = true
        }
      }
    }
  }
  return ids
}

export function canonicalRef(current: Ref | undefined, available: any[]): Ref | undefined {
  if (!current) return undefined
  const ids = aliasSet(current, available)
  // Search every known name, not just FALLBACKS, so chats on a model that was
  // moved out of the default order (Kimi, GLM, Inkling, Nemotron 3 Ultra)
  // still collapse their alias entries onto one cooldown key.
  const known: Ref[] = [...FALLBACKS]
  for (const ref of Object.values(SHORT_NAMES)) {
    if (!known.some((item) => fmt(item) === fmt(ref))) known.push(ref)
  }
  for (const candidate of known) {
    if (candidate.providerID !== current.providerID) continue
    if (identities(candidate).some((id) => ids.has(id))) return candidate
  }
  return current
}

export function availableRef(ref: Ref, available: any[]): boolean {
  return available.some((model) => model.enabled !== false && sameModel(model, ref))
}

export function pickModel(input: {
  current?: Ref
  available: any[]
  models: Map<string, number>
  providers: Map<string, number>
  now: number
  sessionID?: string
  policy?: ChatPolicy
}): Ref | null {
  const current = canonicalRef(input.current, input.available)
  const cooling: { ref: Ref; until: number }[] = []
  for (const candidate of candidatesFor(input.policy)) {
    if (current && fmt(candidate) === fmt(current)) continue
    if (!availableRef(candidate, input.available)) continue
    let until = Math.max(
      input.providers.get(candidate.providerID) ?? 0,
      input.models.get(fmt(candidate)) ?? 0,
    )
    if (input.sessionID) {
      until = Math.max(
        until,
        input.providers.get(input.sessionID + ":" + candidate.providerID) ?? 0,
        input.models.get(input.sessionID + ":" + fmt(candidate)) ?? 0,
      )
    }
    if (until > input.now) {
      cooling.push({ ref: candidate, until })
      continue
    }
    return candidate
  }
  // Everything healthy is cooling: still move off the failed model rather than
  // leave the chat stuck retrying it. The soonest-to-expire wins.
  if (cooling.length) return cooling.sort((a, b) => a.until - b.until)[0].ref
  return null
}

export function cooldownFor(kind: Failure["kind"], retryAfterMs: number, streak = 1): number {
  if (retryAfterMs > 0) return retryAfterMs
  const base =
    kind === "quota"
      ? 5 * 60_000
      : kind === "missing"
        ? 24 * 60 * 60_000
        : kind === "overload"
          ? 5 * 60_000
          : kind === "transport"
            ? 30_000
            : 60_000
  // A model that keeps failing within half an hour is pushed further down the
  // list instead of being retried every couple of minutes: 5, 10, 20, 30 min.
  if (base >= 60 * 60_000) return base
  const steps = Math.max(1, Math.min(streak, 4))
  return Math.min(base * 2 ** (steps - 1), 30 * 60_000)
}
