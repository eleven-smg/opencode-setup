import {
  FALLBACKS,
  SHORT_NAMES,
  availableRef,
  canonicalRef,
  candidatesFor,
  classifyError,
  cooldownFor,
  fmt,
  pickModel,
  resolveRef,
  type ChatPolicy,
  type Ref,
} from "./core"

export const CONTINUE_TEXT =
  "Continue the task from where it stopped. Use the existing chat history and completed tool work; do not restart the task or repeat finished steps."

// Per-chat overrides live next to this plugin so they survive a restart.
// `node:fs` is loaded lazily: if the runtime ever refuses it, rescue keeps
// working with in-memory policies instead of failing to load.
type FsLike = {
  existsSync(path: string): boolean
  readFileSync(path: string, encoding: string): string
  writeFileSync(path: string, data: string): void
}

let cachedFs: FsLike | null | undefined

async function loadFs(): Promise<FsLike | null> {
  if (cachedFs !== undefined) return cachedFs
  try {
    const mod: any = await import("node:fs")
    cachedFs = (mod?.default ?? mod) as FsLike
  } catch {
    cachedFs = null
  }
  return cachedFs
}

function policyPath(): string {
  try {
    const override = (globalThis as any).process?.env?.RESCUE_POLICY_PATH
    if (typeof override === "string" && override) return override
  } catch {}
  try {
    const dir = (import.meta as any).dir
    if (typeof dir === "string" && dir) return dir.replace(/\\/g, "/") + "/policies.json"
  } catch {}
  return "policies.json"
}

function refsFrom(names: string[]): { refs: Ref[]; unknown: string[] } {
  const refs: Ref[] = []
  const unknown: string[] = []
  const seen = new Set<string>()
  for (const name of names) {
    const ref = resolveRef(name)
    if (!ref) {
      unknown.push(String(name))
      continue
    }
    if (seen.has(fmt(ref))) continue
    seen.add(fmt(ref))
    refs.push(ref)
  }
  return { refs, unknown }
}

function policyRefNames(value: any): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) =>
    typeof item === "string"
      ? item
      : item && typeof item.providerID === "string" && typeof item.id === "string"
        ? item.providerID + "/" + item.id
        : String(item),
  )
}

function normalizePolicy(value: any): ChatPolicy {
  const policy: ChatPolicy = {}
  if (typeof value?.fallback === "boolean") policy.fallback = value.fallback
  else if (value?.hold === true) policy.fallback = false
  // policies.json saves avoid/order as Ref objects ({providerID, id}), while
  // older files and /rescue commands use short names or "provider/model".
  // Accept both so saved rules are not silently dropped on reload.
  const avoid = refsFrom(policyRefNames(value?.avoid)).refs
  if (avoid.length) policy.avoid = avoid
  const order = refsFrom(policyRefNames(value?.order)).refs
  if (order.length) policy.order = order
  if (value?.retryForever === true) policy.retryForever = true
  return policy
}

function policyText(policy: ChatPolicy, globalFallback = true): string {
  const fallback =
    typeof policy.fallback === "boolean"
      ? policy.fallback
        ? "on (this chat)"
        : "off (this chat: retries its own model)"
      : globalFallback
        ? "on (global)"
        : "off (global: retries its own model)"
  const parts: string[] = []
  parts.push("fallback: " + fallback)
  parts.push("avoid: " + (policy.avoid?.length ? policy.avoid.map(fmt).join(", ") : "none"))
  parts.push("order: " + (policy.order?.length ? policy.order.map(fmt).join(" -> ") : "global list"))
  if (policy.retryForever) parts.push("retry: always (this chat)")
  return parts.join("; ")
}

export type RescueOptions = {
  reportSessionID: string
  reportDirectory: string
  failureThreshold: number
  continueDelayMs: number
  maxRecoveriesPerSession: number
  fallbackEnabled: boolean
}

type Pending = {
  token: number
  timer: ReturnType<typeof setTimeout>
  continueSent: boolean
  failedAt: number
}

type SessionState = {
  blocked: boolean
  recoveries: number
  switches: number[]
  holds: number[]
  helpRequested: boolean
}

export type SharedState = {
  processed: Map<string, number>
  pending: Map<string, Pending>
  compactions: Map<string, { original?: Ref; compactor: Ref; directory: string; cancelContinue: boolean }>
  sessions: Map<string, SessionState>
  policies: Map<string, ChatPolicy>
  models: Map<string, number>
  providers: Map<string, number>
  lastFailures: Map<string, { at: number; streak: number }>
  lastCounted: Map<string, number>
  failures: { count: number; reported: boolean; entries: string[] }
  paused: boolean
  fallbackEnabled: boolean
  reportInFlight: boolean
  sequence: number
}

export function newSharedState(): SharedState {
  return {
    processed: new Map(),
    pending: new Map(),
    compactions: new Map(),
    sessions: new Map(),
    policies: new Map(),
    models: new Map(),
    providers: new Map(),
    lastFailures: new Map(),
    lastCounted: new Map(),
    failures: { count: 0, reported: false, entries: [] },
    paused: false,
    fallbackEnabled: true,
    reportInFlight: false,
    sequence: 0,
  }
}

function newSessionState(): SessionState {
  return { blocked: false, recoveries: 0, switches: [], holds: [], helpRequested: false }
}

function directoryOf(event: any, fallback: string): string {
  return String(event?.location?.directory ?? fallback)
}

function requestOptions(directory: string): any {
  return { headers: { "x-opencode-directory": directory } }
}

function short(text: string): string {
  const one = String(text).replace(/\s+/g, " ").trim()
  return one.length > 240 ? one.slice(0, 237) + "..." : one
}

function sameDirectory(a: any, b: any): boolean {
  const clean = (value: any) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
  return !!clean(a) && clean(a) === clean(b)
}

export class RescueEngine {
  constructor(
    private ctx: any,
    private options: RescueOptions,
    private shared: SharedState,
  ) {}

  private state(sessionID: string): SessionState {
    let value = this.shared.sessions.get(sessionID)
    if (!value) {
      value = newSessionState()
      this.shared.sessions.set(sessionID, value)
    }
    // A hot reload keeps the old shape: fill in fields added by newer builds.
    value.holds ??= []
    value.switches ??= []
    value.helpRequested ??= false
    return value
  }

  // Each plugin instance is location-scoped, and the same process hosts one per
  // location. Ownership is decided per instance, so the dedupe key has to be
  // per instance too: otherwise a non-owning instance claims an event, returns,
  // and the owning instance never sees it.
  // ---------------------------------------------------------------- policies

  async loadPolicies(): Promise<void> {
    const fs = await loadFs()
    if (!fs) return
    try {
      const path = policyPath()
      if (!fs.existsSync(path)) return
      const raw = JSON.parse(fs.readFileSync(path, "utf8"))
      if (typeof raw?.fallbackEnabled === "boolean") this.shared.fallbackEnabled = raw.fallbackEnabled
      for (const [sessionID, value] of Object.entries(raw?.chats ?? {})) {
        const policy = normalizePolicy(value)
        if (typeof policy.fallback === "boolean" || policy.avoid?.length || policy.order?.length) {
          this.shared.policies.set(sessionID, policy)
        }
      }
    } catch (error) {
      console.error("rescue: could not read policies.json", error)
    }
  }

  private async savePolicies(): Promise<void> {
    const fs = await loadFs()
    if (!fs) return
    try {
      const chats: Record<string, ChatPolicy> = {}
      for (const [sessionID, policy] of this.shared.policies) chats[sessionID] = policy
      fs.writeFileSync(policyPath(), JSON.stringify({ fallbackEnabled: this.shared.fallbackEnabled, chats }, null, 2))
    } catch (error) {
      console.error("rescue: could not write policies.json", error)
    }
  }

  // JSON-friendly view of rescue for the desktop dropdown (rpc.ts).
  snapshot(sessionID?: string) {
    const policy = sessionID ? this.policyOf(sessionID) : {}
    return {
      paused: this.shared.paused,
      fallbackEnabled: this.shared.fallbackEnabled,
      chatFallback: policy.fallback ?? this.shared.fallbackEnabled,
      chatHold: policy.fallback === false,
      chatFollowsGlobal: policy.fallback === undefined,
      avoid: (policy.avoid ?? []).map(fmt),
      order: (policy.order ?? []).map(fmt),
      effective: candidatesFor(policy).map(fmt),
      choices: Object.entries(SHORT_NAMES).map(([name, ref]) => ({ name, ref: fmt(ref) })),
    }
  }

  // Small helpers for the dropdown toggles, so the GUI never has to know the
  // internal policy shape.
  async toggleAvoid(sessionID: string, name: string, on: boolean): Promise<string> {
    const ref = resolveRef(name)
    if (!ref) return `Unknown model "${name}".`
    const current = (this.policyOf(sessionID).avoid ?? []).map(fmt)
    const key = fmt(ref)
    const next = on ? (current.includes(key) ? current : [...current, key]) : current.filter((item) => item !== key)
    const { refs } = refsFrom(next)
    const policy: ChatPolicy = { ...this.policyOf(sessionID) }
    if (refs.length) policy.avoid = refs
    else delete policy.avoid
    this.setPolicy(sessionID, policy)
    await this.savePolicies()
    return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
  }

  async preferFirst(sessionID: string, name: string | null): Promise<string> {
    if (!name) {
      const policy: ChatPolicy = { ...this.policyOf(sessionID) }
      delete policy.order
      this.setPolicy(sessionID, policy)
      await this.savePolicies()
      return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
    }
    const ref = resolveRef(name)
    if (!ref) return `Unknown model "${name}".`
    // Put the model first without throwing away a ranking the user built in
    // the panel: keep every other saved model behind it, in its old order.
    const rest = (this.policyOf(sessionID).order ?? []).filter((item) => fmt(item) !== fmt(ref))
    const policy: ChatPolicy = { ...this.policyOf(sessionID), order: [ref, ...rest] }
    this.setPolicy(sessionID, policy)
    await this.savePolicies()
    return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
  }

  policyOf(sessionID: string): ChatPolicy {
    return this.shared.policies.get(sessionID) ?? {}
  }

  private setPolicy(sessionID: string, policy: ChatPolicy) {
    const empty =
      typeof policy.fallback !== "boolean" &&
      !policy.avoid?.length &&
      !policy.order?.length &&
      policy.retryForever !== true
    if (empty) this.shared.policies.delete(sessionID)
    else this.shared.policies.set(sessionID, policy)
  }

  // Per-chat fallback switch. `on === undefined` clears the override so the
  // chat follows the global switch again.
  async setFallback(sessionID: string, on: boolean | undefined): Promise<string> {
    const policy: ChatPolicy = { ...this.policyOf(sessionID) }
    delete policy.hold
    if (typeof on === "boolean") policy.fallback = on
    else delete policy.fallback
    this.setPolicy(sessionID, policy)
    await this.savePolicies()
    return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
  }

  // Global fallback switch: off means every chat keeps retrying its own model.
  async setGlobalFallback(on: boolean): Promise<string> {
    this.shared.fallbackEnabled = on
    await this.savePolicies()
    return this.status()
  }

  async setAvoid(sessionID: string, names: string[]): Promise<string> {
    const policy: ChatPolicy = { ...this.policyOf(sessionID) }
    if (!names.length) delete policy.avoid
    else {
      const { refs, unknown } = refsFrom(names)
      if (unknown.length && !refs.length) return `Unknown model: ${unknown.join(", ")}. Use: ${Object.keys(SHORT_NAMES).join(", ")}`
      policy.avoid = refs
    }
    this.setPolicy(sessionID, policy)
    await this.savePolicies()
    return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
  }

  async setOrder(sessionID: string, names: string[]): Promise<string> {
    const policy: ChatPolicy = { ...this.policyOf(sessionID) }
    if (!names.length) delete policy.order
    else {
      const { refs, unknown } = refsFrom(names)
      if (unknown.length) return `Unknown model: ${unknown.join(", ")}. Use: ${Object.keys(SHORT_NAMES).join(", ")}`
      policy.order = refs
    }
    this.setPolicy(sessionID, policy)
    await this.savePolicies()
    return policyText(this.policyOf(sessionID), this.shared.fallbackEnabled)
  }

  // If this chat is on a model it is set to avoid, move it to the first model
  // it is allowed to use, before the queued turn runs. Returns true if it moved.
  private async enforcePolicy(sessionID: string, directory: string): Promise<boolean> {
    const policy = this.policyOf(sessionID)
    const avoid = policy.avoid ?? []
    if (!avoid.length) return false
    try {
      const info = await this.ctx.session.get({ sessionID }, requestOptions(directory))
      const available = await this.listModels()
      const current = canonicalRef(info?.model, available)
      if (!current) return false
      if (!avoid.some((ref) => fmt(ref) === fmt(current))) return false
      const next = candidatesFor(policy).find((ref) => availableRef(ref, available))
      if (!next) return false
      await this.ctx.session.switchModel(
        { sessionID, model: { providerID: next.providerID, id: next.id } },
        requestOptions(directory),
      )
      await this.ctx.session.synthetic(
        { sessionID, text: `Rescue: this chat is set to avoid ${fmt(current)}, so I moved it to ${fmt(next)} before your message ran.` },
        requestOptions(directory),
      ).catch(() => {})
      return true
    } catch {
      return false
    }
  }

  // Called when a chat keeps failing with fallback off. Asks the rescue chat's
  // model to diagnose the real cause and then put a clear choice to the user:
  // retry the same model, or say which other model to switch to.
  private async askForHelp(
    sessionID: string,
    directory: string,
    info: any,
    current: Ref,
    failure: { kind: string; message: string; retryAfterMs: number },
    count: number,
    available: any[],
  ): Promise<void> {
    // No rescue chat configured (options.json reportSessionID): stay quiet.
    if (!this.options.reportSessionID) return
    const policy = this.policyOf(sessionID)
    const avoid = new Set((policy.avoid ?? []).map(fmt))
    const choices = candidatesFor(policy)
      .filter((ref) => fmt(ref) !== fmt(current) && !avoid.has(fmt(ref)) && availableRef(ref, available))
      .slice(0, 5)
      .map(fmt)
    const title = String(info?.title ?? "").trim()
    const wait = failure.retryAfterMs > 0 ? `; the provider asked to wait ${Math.round(failure.retryAfterMs / 1000)} seconds` : ""
    const text = [
      `Rescue help request: automatic fallback is OFF, so a chat keeps retrying its own model and keeps failing. It has NOT been moved to another model.`,
      "",
      `Chat: ${sessionID}${title ? ` ("${title}")` : ""}`,
      `Folder: ${directory}`,
      `Model: ${fmt(current)}`,
      `Failed retries in a row: ${count}`,
      `Last error: ${short(failure.message)}`,
      `Error kind: ${failure.kind}${wait}`,
      "",
      "Please find out the real reason this model keeps failing (read the error, check whether it is a rate limit or quota, a model that is gone, an API key or billing issue, or a local network problem). Do not restart OpenCode, do not press Stop on running work, and do not switch the chat's model yourself: fallback is off on purpose so the chat keeps its plan.",
      "",
      "Then post a short message for the user in this chat explaining what failed and why, and ask them to choose one:",
      "1. Retry the same model now (they can also type /rescue retry in the affected chat).",
      `2. Switch that chat to another model. Offer the best available choices: ${choices.join(", ") || "none available right now"}. They can also type /rescue use <model> in that chat.`,
      "3. Keep waiting, or pause rescue.",
    ].join("\n")

    try {
      this.shared.reportInFlight = true
      await this.ctx.session.prompt(
        {
          sessionID: this.options.reportSessionID,
          text,
          delivery: "queue",
          metadata: { source: "opencode-rescue-help", sessionID, model: fmt(current) },
        },
        requestOptions(this.options.reportDirectory),
      )
    } catch (error) {
      this.shared.reportInFlight = false
      console.error("rescue: failed to submit help request", error)
    }
  }

  // /rescue retry: clear this chat's cooldowns and send Continue now.
  async retrySession(sessionID: string, directory: string): Promise<string> {
    const state = this.state(sessionID)
    state.blocked = false
    state.holds = []
    state.helpRequested = false
    try {
      const info = await this.ctx.session.get({ sessionID }, requestOptions(directory))
      const available = await this.listModels()
      const current = canonicalRef(info?.model, available)
      if (current) {
        this.shared.models.delete(fmt(current))
        this.shared.models.delete(sessionID + ":" + fmt(current))
        this.shared.providers.delete(sessionID + ":" + current.providerID)
      }
    } catch {}
    this.scheduleContinue(sessionID, directory, Date.now(), 400)
    return "Rescue: retrying this chat on its current model now."
  }

  // /rescue use <model>: switch this chat to a chosen model and continue.
  async useModel(sessionID: string, directory: string, name: string): Promise<string> {
    const ref = resolveRef(name)
    if (!ref) return `Unknown model "${name}". Use: ${Object.keys(SHORT_NAMES).join(", ")}`
    let available: any[]
    try {
      available = await this.listModels()
    } catch {
      available = []
    }
    if (available.length && !availableRef(ref, available)) return `${fmt(ref)} is not available right now.`
    await this.ctx.session.switchModel(
      { sessionID, model: { providerID: ref.providerID, id: ref.id } },
      requestOptions(directory),
    )
    const state = this.state(sessionID)
    state.blocked = false
    state.holds = []
    state.helpRequested = false
    // Choosing a model by hand lifts an avoid rule on it for this chat.
    const policy: ChatPolicy = { ...this.policyOf(sessionID) }
    if (policy.avoid?.length) {
      const left = policy.avoid.filter((item) => fmt(item) !== fmt(ref))
      if (left.length) policy.avoid = left
      else delete policy.avoid
      this.setPolicy(sessionID, policy)
      await this.savePolicies()
    }
    await this.ctx.session.synthetic(
      { sessionID, text: `Rescue: switched this chat to ${fmt(ref)} on request and continuing.` },
      requestOptions(directory),
    ).catch(() => {})
    this.scheduleContinue(sessionID, directory, Date.now(), 500)
    return `Rescue: switched this chat to ${fmt(ref)} and continuing.`
  }

  private instanceKey = Math.random().toString(36).slice(2, 10)

  private claim(event: any): boolean {
    const id = this.instanceKey + "|" + String(event?.id ?? `${event?.type}:${event?.data?.sessionID}:${event?.created}`)
    if (this.shared.processed.has(id)) return false
    const now = Date.now()
    this.shared.processed.set(id, now)
    for (const [key, at] of this.shared.processed) {
      if (now - at > 60 * 60_000 || this.shared.processed.size > 1500) this.shared.processed.delete(key)
    }
    return true
  }

  private cancel(sessionID: string) {
    const pending = this.shared.pending.get(sessionID)
    if (!pending) return
    clearTimeout(pending.timer)
    this.shared.pending.delete(sessionID)
  }

  // ctx.model.list() returns { location, data }, not a bare array.
  private async listModels(): Promise<any[]> {
    const listed: any = await this.ctx.model.list()
    if (Array.isArray(listed)) return listed
    return Array.isArray(listed?.data) ? listed.data : []
  }

  // Called from the inbox event stream, never from a prompt hook: the hook was
  // what rejected the user's prompts with HTTP 500 on a stale reload. A genuine
  // user prompt is still the only thing that re-arms a session after Stop;
  // rescue's own prompts and synthetic parts do not.
  async onInbox(event: any) {
    const item = event?.data?.item
    if (!item || item.type !== "user") return
    const source = String(item?.payload?.metadata?.source ?? "")
    if (source.startsWith("opencode-rescue")) return
    const sessionID = String(event?.data?.sessionID ?? "")
    if (!sessionID) return
    this.cancel(sessionID)
    const compaction = this.shared.compactions.get(sessionID)
    if (compaction) compaction.cancelContinue = true
    this.shared.sessions.set(sessionID, newSessionState())
    // Move a chat off a model it is set to avoid before the new turn starts,
    // so the first message after setting the rule never runs on the bad model.
    await this.enforcePolicy(sessionID, directoryOf(event, this.ctx.location.directory))
  }

  private async report() {
    if (this.shared.failures.reported || this.shared.reportInFlight) return
    // No rescue chat configured (options.json reportSessionID): skip the report.
    if (!this.options.reportSessionID) return
    this.shared.failures.reported = true
    const lines = this.shared.failures.entries.slice(-this.options.failureThreshold)
    const text = [
      `Rescue alert: ${this.options.failureThreshold} model turns failed in a row with no successful turn in between, across chats.`,
      "",
      "Please diagnose and fix the root cause, not just the latest error. Check the provider quota and retryAfterMs, whether the model is still available, and which fallback model should handle this kind of failure next. Use capable free/available models first. Tell me what you fixed or the exact action I need to take.",
      "",
      "Recent failures:",
      ...lines.map((line, index) => `${index + 1}. ${line}`),
      "",
      "Automatic recovery notices have already been posted in the affected chats. Do not press Stop on any work currently running.",
    ].join("\n")

    try {
      this.shared.reportInFlight = true
      await this.ctx.session.prompt(
        {
          sessionID: this.options.reportSessionID,
          text,
          delivery: "queue",
          metadata: { source: "opencode-rescue-report" },
        },
        requestOptions(this.options.reportDirectory),
      )
    } catch (error) {
      this.shared.reportInFlight = false
      console.error("rescue: failed to submit diagnosis request", error)
    }
  }

  private async recordFailure(sessionID: string, model: Ref | undefined, failure: any, directory: string) {
    // The app retries a failing request several times on its own, so one wall
    // episode arrives as a burst of identical events (eight of them within five
    // minutes during the 2026-12-07 OpenCode wall). Counting every retry would
    // trip the three-failure report on a single episode that recovery is
    // already escaping, so an identical failure from the same chat and model
    // within five minutes counts once.
    const now = Date.now()
    // Dedupe identical failure bursts across chats too: when one upstream model
    // is congested, several chats hit the same error within minutes and that is
    // one outage episode, not one failure per chat.
    // Report episodes group every failure of the same model within ten minutes,
    // even when the upstream wording changes: NVIDIA's 429, queue 503 and
    // "Service temporarily overloaded" are one congestion episode, not three
    // separate failures. Refusals and unknown models still use the exact
    // message so unrelated problems count separately.
    const grouped = failure.kind !== "refusal" && !!model
    const key = (model ? fmt(model) : "?") + (grouped ? "|model-episode" : "|" + short(failure.message))
    const episodeWindow = grouped ? 10 * 60_000 : 5 * 60_000
    const lastCountedAt = this.shared.lastCounted.get(key) ?? 0
    if (now - lastCountedAt < episodeWindow) {
      this.shared.lastCounted.set(key, now)
      return
    }
    this.shared.lastCounted.set(key, now)
    for (const [k, at] of this.shared.lastCounted) {
      if (now - at > 60 * 60_000 || this.shared.lastCounted.size > 500) this.shared.lastCounted.delete(k)
    }
    this.shared.failures.count += 1
    this.shared.failures.entries.push(
      `${directory} | ${sessionID} | ${model ? fmt(model) : "unknown model"} | ${short(failure.message)}`,
    )
    this.shared.failures.entries = this.shared.failures.entries.slice(-12)
    if (this.shared.failures.count >= this.options.failureThreshold) await this.report()
  }

  private async success(event: any) {
    const sessionID = String(event?.data?.sessionID ?? "")
    if (!sessionID) return
    this.cancel(sessionID)
    this.shared.sessions.set(sessionID, newSessionState())
    this.shared.failures = { count: 0, reported: false, entries: [] }
    this.shared.lastCounted.clear()
    if (sessionID === this.options.reportSessionID) this.shared.reportInFlight = false

    const directory = directoryOf(event, this.ctx.location.directory)
    try {
      const info = await this.ctx.session.get({ sessionID }, requestOptions(directory))
      const current = canonicalRef(info?.model, await this.listModels())
      if (current) {
        this.shared.models.delete(fmt(current))
        this.shared.models.delete(sessionID + ":" + fmt(current))
        this.shared.providers.delete(current.providerID)
        this.shared.providers.delete(sessionID + ":" + current.providerID)
        this.shared.lastFailures.delete(fmt(current))
      }
    } catch {}
  }

  private scheduleContinue(sessionID: string, directory: string, failedAt: number, delayMs = this.options.continueDelayMs) {
    this.cancel(sessionID)
    const token = ++this.shared.sequence
    const pending: Pending = {
      token,
      continueSent: false,
      failedAt,
      timer: setTimeout(() => void this.continueNow(sessionID, directory, token), Math.max(0, delayMs)),
    }
    this.shared.pending.set(sessionID, pending)
  }

  private async continueNow(sessionID: string, directory: string, token: number) {
    const pending = this.shared.pending.get(sessionID)
    if (!pending || pending.token !== token) return
    if (this.shared.paused || this.state(sessionID).blocked) {
      this.cancel(sessionID)
      return
    }

    try {
      const info = await this.ctx.session.get({ sessionID }, requestOptions(directory))
      // A real turn started after the failure: never add a duplicate Continue.
      if (Number(info?.time?.busy ?? 0) > pending.failedAt) {
        this.cancel(sessionID)
        return
      }
    } catch {
      this.cancel(sessionID)
      return
    }

    pending.continueSent = true
    try {
      await this.ctx.session.prompt(
        {
          sessionID,
          text: CONTINUE_TEXT,
          delivery: "queue",
          metadata: { source: "opencode-rescue-continue", recovery: token },
        },
        requestOptions(directory),
      )
      this.shared.pending.delete(sessionID)
    } catch (error: any) {
      this.shared.pending.delete(sessionID)
      await this.ctx.session.synthetic(
        { sessionID, text: "Rescue: model switched, but automatic Continue could not be sent: " + short(error?.message ?? String(error)) },
        requestOptions(directory),
      ).catch(() => {})
    }
  }

  private async compactRefusal(sessionID: string, directory: string, current: Ref | undefined, available: any[]) {
    const candidates = [
      { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
      { providerID: "openrouter", id: "openrouter/free" },
    ].filter((ref) => ref.providerID !== current?.providerID)
    const now = Date.now()
    // Keep this chat off the model that rejected its history for an hour,
    // even if a later error makes rescue pick a model again.
    if (current) this.shared.models.set(sessionID + ":" + fmt(current), now + 60 * 60_000)
    const compactor = candidates.find((ref) =>
      availableRef(ref, available) &&
      (this.shared.providers.get(ref.providerID) ?? 0) <= now &&
      (this.shared.providers.get(sessionID + ":" + ref.providerID) ?? 0) <= now,
    )
    if (!compactor) return false

    try {
      await this.ctx.session.switchModel(
        { sessionID, model: { providerID: compactor.providerID, id: compactor.id } },
        requestOptions(directory),
      )
      this.shared.compactions.set(sessionID, { original: current, compactor, directory, cancelContinue: false })
      await this.ctx.session.compact({ sessionID, delivery: "queue" }, requestOptions(directory))
      await this.ctx.session.synthetic(
        {
          sessionID,
          text: `Rescue: this history was content-screened. I am compacting it with ${fmt(compactor)}, then continuing in this same chat with ${fmt(compactor)}. No separate chat is needed.`,
        },
        requestOptions(directory),
      ).catch(() => {})
      return true
    } catch (error) {
      this.shared.compactions.delete(sessionID)
      if (current) {
        await this.ctx.session.switchModel(
          { sessionID, model: { providerID: current.providerID, id: current.id } },
          requestOptions(directory),
        ).catch(() => {})
      }
      return false
    }
  }

  private async handoffRefusal(sessionID: string, directory: string, info: any, available: any[], refused?: Ref) {
    // Never start the clean continuation on the model that rejected the
    // history; pick the best healthy model other than the refusing one.
    const next = pickModel({
      current: refused,
      available,
      models: this.shared.models,
      providers: this.shared.providers,
      now: Date.now(),
      sessionID,
      policy: this.policyOf(sessionID),
    })
    if (!next) {
      await this.ctx.session.synthetic(
        { sessionID, text: "Rescue: this history was content-screened, and no model is available for a clean continuation. I did not resend the history." },
        requestOptions(directory),
      ).catch(() => {})
      return
    }

    const title = String(info?.title ?? "Previous task")
    const continuationTitle = title + " - clean continuation"
    const created = await this.ctx.session.create(
      {
        title: continuationTitle,
        model: { providerID: next.providerID, id: next.id },
        location: { directory },
        metadata: { source: "opencode-rescue-handoff", originSessionID: sessionID },
      },
      requestOptions(directory),
    )
    const text = [
      `Continue the existing task from this workspace. The previous chat "${title}" could not continue because the provider rejected its large history.`,
      "Do not import, request or resend that history. First inspect the current files, git status/diff and project state documents (including AGENTS.md, memory/STATE.md and memory/SESSION-LOG.md when present) to reconstruct what is already done. Verify facts instead of assuming them.",
      "Continue the remaining safe work without repeating completed external side effects. If a piece is refusal-prone, split the work into smaller neutral standalone pieces and use route_task when it is available. Report exactly what is verified and what remains.",
      `Original session ID for reference only: ${sessionID}`,
    ].join("\n\n")
    await this.ctx.session.prompt(
      {
        sessionID: created.id,
        text,
        delivery: "queue",
        metadata: { source: "opencode-rescue-handoff", originSessionID: sessionID },
      },
      requestOptions(directory),
    )
    await this.ctx.session.synthetic(
      {
        sessionID,
        text: `Rescue: the provider kept rejecting this chat's history. I started "${continuationTitle}" (${created.id}) in the same folder with a short workspace-based handoff instead of resending the history. This original chat is unchanged.`,
      },
      requestOptions(directory),
    ).catch(() => {})
  }

  private async failure(event: any) {
    const sessionID = String(event?.data?.sessionID ?? "")
    if (!sessionID) return
    const eventDirectory = directoryOf(event, this.ctx.location.directory)
    const failure = classifyError(event?.data?.error)
    if (failure.kind === "stopped") {
      this.state(sessionID).blocked = true
      this.cancel(sessionID)
      return
    }
    if (this.state(sessionID).blocked || this.shared.paused) return
    if (sessionID === this.options.reportSessionID && this.shared.reportInFlight) return
    if (failure.kind === "other") return

    let info: any
    let available: any[]
    try {
      info = await this.ctx.session.get({ sessionID }, requestOptions(this.ctx.location.directory))
      available = await this.listModels()
    } catch (error) {
      console.error("rescue: could not inspect failed session", error)
      return
    }

    const directory = String(info?.location?.directory ?? eventDirectory)
    const owns = [this.ctx.location.directory, this.ctx.location.project?.directory, this.ctx.location.project?.canonical]
      .some((candidate) => sameDirectory(directory, candidate))
    // Event streams are shared, but plugin instances are location-scoped and
    // globalThis is not shared between their isolated runtimes. Only the real
    // owner may act, otherwise two windows switch and continue the same chat.
    if (!owns) return

    const current = canonicalRef(info?.model, available)
    await this.recordFailure(sessionID, current, failure, directory)

    const state = this.state(sessionID)
    if (failure.kind === "refusal") {
      if (state.recoveries < this.options.maxRecoveriesPerSession) {
        state.recoveries += 1
        try {
          const compacting = await this.compactRefusal(sessionID, directory, current, available)
          if (!compacting) await this.handoffRefusal(sessionID, directory, info, available, current)
        } catch (error: any) {
          await this.ctx.session.synthetic(
            { sessionID, text: "Rescue: the history was content-screened, and a clean continuation could not be started: " + short(error?.message ?? String(error)) },
            requestOptions(directory),
          ).catch(() => {})
        }
      }
      return
    }

    // A hard wall (daily cap, missing/disabled model) cannot be waited out by
    // sending a new message: the chat would just keep retrying the dead model.
    // Move it even when the switch budget is spent, otherwise recovery stalls
    // and the app loops on the same failing model.
    const dailyCap =
      failure.kind === "quota" &&
      // OpenRouter's "requires more credits" is a $0-balance wall for chats
      // whose max_tokens exceed the free tier; the free lane's counters reset
      // daily, so midnight UTC is the right time to look at it again.
      /free-models-per-day|per-day|daily|requires more credits/i.test(failure.message)
    const hardWall =
      failure.kind === "missing" ||
      (failure.kind === "quota" &&
        /free usage limit|subscribe to opencode go|free-models-per-day|per-day|daily limit|insufficient credit|payment required|billing|requires more credits/i.test(
          failure.message,
        ))

    const now = Date.now()
    let appliedCooldown = 0

    // Cool the failed model before any budget decision. A chat that is holding
    // must still record that this model is bad, or the next turn retries it.
    if (current) {
      // Same model failing again within half an hour: lengthen its cooldown.
      const key = fmt(current)
      const previous = this.shared.lastFailures.get(key)
      const streak = previous && now - previous.at <= 30 * 60_000 ? previous.streak + 1 : 1
      this.shared.lastFailures.set(key, { at: now, streak })
      let cooldown = cooldownFor(failure.kind, failure.retryAfterMs, streak)
      // A daily allowance resets at midnight UTC, not in five minutes.
      if (dailyCap) {
        const midnight = new Date()
        midnight.setUTCHours(24, 0, 0, 0)
        cooldown = Math.max(cooldown, midnight.getTime() - Date.now())
      }
      // OpenCode's free allowance is not a short rate limit: a walled chat stays
      // walled for about an hour while its usage ages out. A five-minute
      // cooldown just sends the next turn into the same wall.
      const openCodeWall = failure.kind === "quota" && /free usage limit|subscribe to opencode go/i.test(failure.message)
      if (openCodeWall) {
        // A heavy chat re-exhausts its per-chat allowance about every hour, so
        // a fixed hour only postpones the next wall. Double the lane cooldown
        // each time (60 -> 120 -> 180 -> capped at 240 minutes) so the chat
        // settles on the stronger providers instead of stepping back into the
        // wall every hour.
        const laneKey = sessionID + ":lane-opencode"
        const previousLane = this.shared.lastFailures.get(laneKey)
        const laneStreak = previousLane && now - previousLane.at <= 3 * 60 * 60_000 ? previousLane.streak + 1 : 1
        this.shared.lastFailures.set(laneKey, { at: now, streak: laneStreak })
        cooldown = Math.max(cooldown, Math.min(60 * laneStreak, 240) * 60_000)
      }
      const until = now + cooldown
      appliedCooldown = cooldown
      // A DNS failure (getaddrinfo ENOTFOUND / EAI_AGAIN) is not about one
      // model: every sibling on that provider fails the same way. Cool the
      // whole provider briefly so the chat moves to another provider instead
      // of bouncing through every model on an unresolvable host.
      const dnsFailure = /getaddrinfo|enotfound|eai_again/i.test(failure.message)
      if (dnsFailure) {
        this.shared.providers.set(current.providerID, Math.max(until, now + 2 * 60_000))
      }
      // Only an account-level limit or a provider-wide episode justifies cooling
      // a whole provider. NVIDIA's single 429/503 is per-model queue pressure: a
      // busy Kimi says nothing about Nemotron or Mistral, so those stay usable
      // unless a second model from the same provider also fails within five
      // minutes.
      const accountWide = failure.kind === "quota" && hardWall
      if (current.providerID === "opencode") {
        // A fresh chat was verified to answer while this chat was walled, so the
        // free allowance behaves per chat. Cool the whole OpenCode lane for this
        // chat only; never park every other chat on the strength of one wall.
        this.shared.models.set(sessionID + ":" + fmt(current), until)
        if (failure.kind === "quota") this.shared.providers.set(sessionID + ":opencode", until)
      } else {
        this.shared.models.set(fmt(current), until)
        if (failure.kind === "quota" && accountWide) this.shared.providers.set(current.providerID, until)
        // On 2026-12-18 NVIDIA reset, timed out and rate-limited both Kimi and
        // GLM inside the same hour. On 2026-12-21 Kimi and GLM hung past 45 s
        // while Qwen, Nemotron Lightning, Inkling 2 small and Inkling 2 mini
        // answered in 1-3 s with the same key and no proxy. NVIDIA's pressure
        // is per model, so a sibling failure only cools the provider when no
        // other usable fallback model on it is left to move to.
        const siblingFailed = FALLBACKS.some((ref) => {
          if (ref.providerID !== current.providerID || fmt(ref) === fmt(current)) return false
          const other = this.shared.lastFailures.get(fmt(ref))
          return !!other && now - other.at <= 10 * 60_000
        })
        const providerHasHealthySibling = FALLBACKS.some((ref) => {
          if (ref.providerID !== current.providerID || fmt(ref) === fmt(current)) return false
          if (!availableRef(ref, available)) return false
          return Math.max(this.shared.models.get(fmt(ref)) ?? 0, this.shared.providers.get(fmt(ref)) ?? 0) <= now
        })
        if (siblingFailed && !providerHasHealthySibling) {
          const providerCooldown = failure.kind === "quota" || failure.kind === "overload" ? 5 * 60_000 : 2 * 60_000
          this.shared.providers.set(current.providerID, Math.max(until, now + providerCooldown))
        }
      }
    }

    const policy = this.policyOf(sessionID)
    const avoided = (policy.avoid ?? []).some(
      (ref) => ref.providerID === current?.providerID && ref.id === current?.id,
    )
    // Fallback may be turned off globally or for this one chat. Then the chat
    // keeps its own model (and plan) and retries it instead of switching.
    const allowSwitch = policy.fallback ?? this.shared.fallbackEnabled
    const holdable = !allowSwitch && !hardWall && failure.kind !== "missing"

    if (holdable && current) {
      // A burst of identical events only schedules this once.
      if (this.shared.pending.has(sessionID)) return
      state.holds = (state.holds ?? []).filter((at) => now - at < 60 * 60_000)
      state.holds = state.holds.concat(now)
      const count = state.holds.length
      const wait = Math.min(Math.max(appliedCooldown, 30_000), 10 * 60_000)
      const minutes = Math.max(1, Math.round(wait / 60_000))
      if (count === 1) {
        await this.ctx.session.synthetic(
          {
            sessionID,
            text: `Rescue: fallback is off, so I am keeping this chat on ${fmt(current)} instead of switching. Retrying in about ${minutes} min. After ${this.options.failureThreshold} failed retries I will ask the rescue chat for help.`,
          },
          requestOptions(directory),
        ).catch(() => {})
      }
      if (count >= 3 && !state.helpRequested) {
        state.helpRequested = true
        await this.ctx.session.synthetic(
          {
            sessionID,
            text: `Rescue: ${fmt(current)} has failed ${count} times and fallback is off. I asked the rescue chat for help to find the cause. This chat stays on ${fmt(current)} with its plan.`,
          },
          requestOptions(directory),
        ).catch(() => {})
        await this.askForHelp(sessionID, directory, info, current, failure, count, available)
      }
      if (count >= 5 && policy.retryForever !== true) {
        await this.ctx.session.synthetic(
          {
            sessionID,
            text: `Rescue: ${fmt(current)} failed ${count} times with fallback off, so I stopped retrying to avoid a loop. The chat is still on ${fmt(current)} with its plan. Type /rescue retry to try again, /rescue use <model> to switch, or /rescue fallback on to allow automatic switching.`,
          },
          requestOptions(directory),
        ).catch(() => {})
        return
      }
      this.scheduleContinue(sessionID, directory, now, count >= 3 ? 10 * 60_000 : wait)
      return
    }

    // A model the chat is set to avoid counts as a hard wall: always move it,
    // even when the normal switch budget is spent.
    const mustMove = hardWall || avoided

    // A rolling window, not a lifetime budget: a chat that fails once every
    // 20 minutes should always recover, while a tight failure loop stops after
    // three switches in five minutes. A lifetime cap leaves a chat parked on a
    // dead model forever, which is worse than trying another one.
    const previousSwitches = Array.isArray(state.switches) ? state.switches : []
    const recent = previousSwitches.filter((at) => now - at < 5 * 60_000)
    if (recent.length >= this.options.maxRecoveriesPerSession && !mustMove) {
      await this.ctx.session.synthetic(
        {
          sessionID,
          text: `Rescue: ${recent.length} switches in the last 5 minutes, so I am holding here to avoid a loop. A new message from you re-arms it. The repeated-failure report has been sent to the rescue chat.`,
        },
        requestOptions(directory),
      ).catch(() => {})
      return
    }

    const next = pickModel({
      current,
      available,
      models: this.shared.models,
      providers: this.shared.providers,
      now: Date.now(),
      sessionID,
      policy,
    })
    if (!next) {
      await this.ctx.session.synthetic(
        {
          sessionID,
          text: "Rescue: no healthy alternative model is available right now. I did not send another Continue. The repeated-failure report goes to the rescue chat after three failures.",
        },
        requestOptions(directory),
      ).catch(() => {})
      return
    }

    const from = current ? fmt(current) : "the previous model"
    await this.ctx.session.switchModel(
      { sessionID, model: { providerID: next.providerID, id: next.id } },
      requestOptions(directory),
    )
    state.recoveries += 1
    state.switches = recent.concat(now)
    await this.ctx.session.synthetic(
      { sessionID, text: `Recovered: ${from} failed, switched to ${fmt(next)} and continuing.` },
      requestOptions(directory),
    ).catch(() => {})
    this.scheduleContinue(sessionID, directory, Date.now())
  }

  private async compactionEnded(event: any) {
    const sessionID = String(event?.data?.sessionID ?? "")
    const pending = this.shared.compactions.get(sessionID)
    if (!pending) return
    this.shared.compactions.delete(sessionID)
    if (this.state(sessionID).blocked) return

    // Stay on the compactor. Switching back to the model that rejected the
    // history would resend the screened content and fail again in a loop.
    await this.ctx.session.synthetic(
      {
        sessionID,
        text: `Rescue: history compacted. Continuing in this same chat with ${fmt(pending.compactor)}.`,
      },
      requestOptions(pending.directory),
    ).catch(() => {})
    if (!pending.cancelContinue) this.scheduleContinue(sessionID, pending.directory, Date.now())
  }

  private async compactionFailed(event: any) {
    const sessionID = String(event?.data?.sessionID ?? "")
    const pending = this.shared.compactions.get(sessionID)
    if (!pending) return
    this.shared.compactions.delete(sessionID)
    const failure = classifyError(event?.data?.error)
    if (failure.kind === "stopped" || this.state(sessionID).blocked) return

    try {
      const info = await this.ctx.session.get({ sessionID }, requestOptions(pending.directory))
      const available = await this.listModels()
      await this.handoffRefusal(sessionID, pending.directory, info, available, pending.original)
    } catch (error: any) {
      await this.ctx.session.synthetic(
        { sessionID, text: "Rescue: compaction failed and a clean continuation could not be started: " + short(error?.message ?? String(error)) },
        requestOptions(pending.directory),
      ).catch(() => {})
    }
  }

  async onEvent(event: any) {
    if (!this.claim(event)) return
    const type = String(event?.type ?? "")
    const sessionID = String(event?.data?.sessionID ?? "")

    if (type === "session.inbox.enqueued") {
      await this.onInbox(event)
      return
    }
    if (type === "session.compaction.ended") {
      await this.compactionEnded(event)
      return
    }
    if (type === "session.compaction.failed") {
      await this.compactionFailed(event)
      return
    }
    if (type === "session.execution.interrupted") {
      if (!sessionID) return
      this.state(sessionID).blocked = true
      this.shared.compactions.delete(sessionID)
      this.cancel(sessionID)
      return
    }
    if (type === "session.execution.succeeded") {
      await this.success(event)
      return
    }
    if (type === "session.execution.started") {
      const pending = this.shared.pending.get(sessionID)
      if (pending && !pending.continueSent) this.cancel(sessionID)
      return
    }
    if (type === "session.execution.failed") await this.failure(event)
  }

  status(sessionID?: string): string {
    const now = Date.now()
    const policy = sessionID ? this.policyOf(sessionID) : {}
    const order = candidatesFor(policy)
    const models = order.map((ref) => {
      const until = Math.max(this.shared.models.get(fmt(ref)) ?? 0, this.shared.providers.get(ref.providerID) ?? 0)
      return `- ${fmt(ref)}: ${until > now ? "cooling down until " + new Date(until).toLocaleString() : "available"}`
    })
    // Per-chat cooldowns (OpenCode walls) live under "<sessionID>:..." keys and
    // are invisible in a global-only readout, which made the 2026-12-07 wall
    // diagnosis look like "everything available" while the chat stayed walled.
    const scoped: string[] = []
    for (const [key, until] of [...this.shared.providers, ...this.shared.models]) {
      if (until <= now || !key.includes(":")) continue
      const sep = key.indexOf(":")
      scoped.push(`- chat ${key.slice(0, sep)}: ${key.slice(sep + 1)} cooling until ${new Date(until).toLocaleString()}`)
    }
    return [
      `Rescue: ${this.shared.paused ? "PAUSED" : "ON"}`,
      `Fallback: ${this.shared.fallbackEnabled ? "ON (switch chat to a healthy model on failure)" : "OFF (every chat keeps retrying its own model)"}`,
      `Consecutive failures: ${this.shared.failures.count}; report threshold: ${this.options.failureThreshold}`,
      `Report chat: ${this.options.reportSessionID}`,
      ...(sessionID ? [`This chat (${sessionID}) policy: ${policyText(policy, this.shared.fallbackEnabled)}`, `This chat order: ${order.map(fmt).join(" -> ")}`] : []),
      ...models,
      ...scoped.sort(),
    ].join("\n")
  }
}
