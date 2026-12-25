import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { canonicalRef, candidatesFor, classifyError, cooldownFor, FALLBACKS, fmt, pickModel, resolveRef } from "./core"
import { CONTINUE_TEXT, RescueEngine, newSharedState, type RescueOptions } from "./engine"

// Never let the tests touch the real per-chat policies file.
process.env.RESCUE_POLICY_PATH = join(tmpdir(), "opencode", "rescue-test-policies.json")

const upstream: Record<string, string> = {
  "nvidia/kimi-k3.1-pro": "moonshotai/kimi-k3.1-pro",
  "nvidia/nemotron-3-ultra-550b-a55b": "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/mistral-large-4-1t-a52b": "mistralai/mistral-large-4-1t-a52b",
  "nvidia/glm-5.3-flash": "z-ai/glm-5.3-flash",
}

function available() {
  return [
    ...FALLBACKS.map((ref) => ({
      ...ref,
      modelID: upstream[fmt(ref)] ?? ref.id,
      enabled: true,
      capabilities: { tools: true },
    })),
    // Kimi is out of the default order but still installed under two local ids
    // for the same upstream model; keep both so alias folding is exercised.
    { providerID: "nvidia", id: "kimi-k3.1-pro", modelID: "moonshotai/kimi-k3.1-pro", enabled: true },
    { providerID: "nvidia", id: "moonshotai/kimi-k3.1-pro", modelID: "moonshotai/kimi-k3.1-pro", enabled: true },
  ]
}

function fixture(delay = 0, directory = "C:/work", shared = newSharedState()) {
  const infos = new Map<string, any>()
  const switches: any[] = []
  const prompts: any[] = []
  const synthetic: any[] = []
  const created: any[] = []
  const compactions: any[] = []
  const ctx: any = {
    location: { directory },
    // The real API returns { location, data }; the engine must unwrap it.
    model: { list: async () => ({ location: directory, data: available() }) },
    session: {
      get: async ({ sessionID }: any) => infos.get(sessionID),
      create: async (input: any) => {
        created.push(input)
        const info = { id: "ses_clean", title: input.title, model: input.model, location: input.location, time: { busy: 1, idle: 2 } }
        infos.set(info.id, info)
        return info
      },
      switchModel: async ({ sessionID, model }: any) => {
        switches.push({ sessionID, model })
        infos.get(sessionID).model = model
      },
      compact: async (input: any) => {
        compactions.push(input)
        return input
      },
      prompt: async (input: any) => {
        prompts.push(input)
        return input
      },
      synthetic: async (input: any) => {
        synthetic.push(input)
        return input
      },
    },
  }
  const options: RescueOptions = {
    reportSessionID: "ses_report",
    reportDirectory: "C:/work",
    failureThreshold: 3,
    continueDelayMs: delay,
    maxRecoveriesPerSession: 3,
    fallbackEnabled: true,
  }
  const engine = new RescueEngine(ctx, options, shared)
  return { infos, switches, prompts, synthetic, created, compactions, shared, engine }
}

function chat(fixture: ReturnType<typeof fixture>, id: string, model: any, directory = "C:/work") {
  fixture.infos.set(id, { id, model, time: { busy: 1, idle: 2 }, location: { directory } })
}

function failed(id: string, sessionID: string, error: any) {
  return {
    id,
    created: Date.now(),
    type: "session.execution.failed",
    location: { directory: "C:/work" },
    data: { sessionID, error },
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("error classification", () => {
  test("reads provider quota and retry time", () => {
    const result = classifyError({ type: "provider.quota-exceeded", status: 429, message: "Free usage limit reached", retryAfterMs: 77_995_000 })
    expect(result.kind).toBe("quota")
    expect(result.recoverable).toBe(true)
    expect(result.retryAfterMs).toBe(77_995_000)
  })

  test("never treats a stop as recoverable", () => {
    expect(classifyError({ type: "provider.aborted", message: "Request aborted" }).kind).toBe("stopped")
    expect(classifyError({ type: "session.interrupted", message: "interrupted by user" }).recoverable).toBe(false)
  })

  test("keeps content screening separate", () => {
    expect(classifyError({ type: "provider.invalid-request", message: "input rejected by content safety screening" }).kind).toBe("refusal")
  })

  test("a content-screening outage is overload, not a refusal", () => {
    const down = classifyError({
      type: "provider.internal",
      status: 503,
      message: "content safety screening is temporarily unavailable",
    })
    expect(down.kind).toBe("overload")
    expect(down.recoverable).toBe(true)
    const unavailable = classifyError({
      type: "provider.internal",
      status: 503,
      message: "Service temporarily overloaded",
    })
    expect(unavailable.kind).toBe("overload")
  })

  test("NVIDIA queue timeout is overload, not a quota wall", () => {
    const result = classifyError({
      status: 503,
      message: 'router policy class "default" queue max_wait_ms limit reached (current=15000, limit=15000)',
    })
    expect(result.kind).toBe("overload")
    expect(result.recoverable).toBe(true)
  })

  test("timed-out response headers are capacity overload, not a socket blip", () => {
    const result = classifyError({ type: "provider.transport", message: "Timed out waiting for response headers" })
    expect(result.kind).toBe("overload")
    expect(result.recoverable).toBe(true)
    // A header timeout means the model was queued, not that the connection
    // reset: park it for minutes so the next turn does not pay the same wait.
    expect(cooldownFor(result.kind, result.retryAfterMs)).toBeGreaterThanOrEqual(5 * 60_000)
  })

  test("Unsupported Media Type is not retried as a recoverable provider fault", () => {
    const result = classifyError({ type: "provider.invalid-request", status: 415, message: "Unsupported Media Type" })
    expect(result.kind).toBe("other")
    expect(result.recoverable).toBe(false)
  })

  test("canonicalizes NVIDIA's upstream model ID", () => {
    const result = canonicalRef({ providerID: "nvidia", id: "moonshotai/kimi-k3.1-pro" }, available())
    expect(fmt(result!)).toBe("nvidia/kimi-k3.1-pro")
  })
})

describe("rescue engine", () => {
  test("switches, notices, continues, and reports once after three failures", async () => {
    const f = fixture()
    chat(f, "ses_a", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    chat(f, "ses_b", { providerID: "opencode", id: "mimo-v2.6-flash-free" })
    chat(f, "ses_c", { providerID: "nvidia", id: "moonshotai/kimi-k3.1-pro" })

    await f.engine.onEvent(failed("evt1", "ses_a", { status: 429, message: "Too many requests", retryAfterMs: 77_995_000 }))
    await sleep(10)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(f.prompts[0].text).toBe(CONTINUE_TEXT)
    expect(f.synthetic.some((x) => x.text === "Recovered: opencode/deepseek-v4.1-flash-free failed, switched to nvidia/qwen/qwen4-35b-a3b and continuing.")).toBe(true)
    expect(f.shared.providers.get("ses_a:opencode")! - Date.now()).toBeGreaterThan(77_000_000)
    expect(f.shared.providers.has("opencode")).toBe(false)

    await f.engine.onEvent(failed("evt2", "ses_b", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(fmt(f.switches[1].model)).toBe("nvidia/qwen/qwen4-35b-a3b")

    await f.engine.onEvent(failed("evt3", "ses_c", { message: "ECONNRESET: socket closed" }))
    await sleep(10)
    expect(fmt(f.switches[2].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(f.shared.failures.count).toBe(3)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-continue")).toHaveLength(3)
    const reports = f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")
    expect(reports).toHaveLength(1)
    expect(reports[0].sessionID).toBe("ses_report")
    expect(reports[0].delivery).toBe("queue")
    expect(reports[0].text).toContain("Please diagnose and fix the root cause")

    await f.engine.onEvent(failed("evt4", "ses_c", { message: "ECONNRESET: socket closed" }))
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")).toHaveLength(1)

    await f.engine.onEvent({ id: "success", type: "session.execution.succeeded", location: { directory: "C:/work" }, data: { sessionID: "ses_b" } })
    expect(f.shared.failures.count).toBe(0)
    expect(f.shared.failures.reported).toBe(false)
  })

  test("an OpenCode free wall cools that chat's lane for an hour, not the provider", async () => {
    const f = fixture()
    chat(f, "ses_wall", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(
      failed("wall", "ses_wall", { status: 429, message: "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going" }),
    )
    await sleep(10)
    expect(f.shared.providers.has("opencode")).toBe(false)
    expect(f.shared.providers.get("ses_wall:opencode")! - Date.now()).toBeGreaterThan(50 * 60_000)
    expect(fmt(f.switches[0].model)).not.toContain("opencode/")
  })

  test("a wall in one chat does not block OpenCode in another chat", async () => {
    const f = fixture()
    chat(f, "ses_huge", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    chat(f, "ses_fresh", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(
      failed("huge", "ses_huge", { status: 429, message: "Free usage limit reached. Subscribe to OpenCode Go to keep going" }),
    )
    await sleep(10)
    await f.engine.onEvent(failed("fresh", "ses_fresh", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(f.shared.providers.has("opencode")).toBe(false)
    expect(fmt(f.switches[1].model)).not.toBe("opencode/deepseek-v4.1-flash-free")
  })

  test("an NVIDIA queue limit cools only that model, not the whole provider", async () => {
    const f = fixture()
    chat(f, "ses_nv", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(
      failed("nv", "ses_nv", { status: 503, message: 'router policy class "default" queue max_wait_ms limit reached (current=15001, limit=15000)' }),
    )
    await sleep(10)
    expect(f.shared.models.has("nvidia/kimi-k3.1-pro")).toBe(true)
    expect(f.shared.providers.has("nvidia")).toBe(false)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("a daily free cap cools the provider until reset, not five minutes", async () => {
    const f = fixture()
    chat(f, "ses_or", { providerID: "openrouter", id: "openrouter/free" })
    await f.engine.onEvent(
      failed("or", "ses_or", { status: 429, message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day" }),
    )
    await sleep(10)
    expect(f.shared.providers.has("openrouter")).toBe(true)
    expect(f.shared.providers.get("openrouter")! - Date.now()).toBeGreaterThan(60 * 60_000)
  })

  test("an OpenRouter credits wall is a hard wall that cools the provider", async () => {
    const f = fixture()
    chat(f, "ses_big", { providerID: "openrouter", id: "openrouter/free" })
    await f.engine.onEvent(
      failed("big", "ses_big", { message: "This request requires more credits, or fewer max_tokens. You requested up to 25000 tokens" }),
    )
    await sleep(10)
    expect(f.shared.providers.has("openrouter")).toBe(true)
    expect(f.shared.providers.get("openrouter")! - Date.now()).toBeGreaterThan(4 * 60_000)
    expect(fmt(f.switches[0].model)).not.toBe("openrouter/openrouter/free")
  })

  test("a burst of identical retries counts as one failure for the report", async () => {
    const f = fixture()
    const wall = { status: 429, message: "Free usage limit reached. Subscribe to OpenCode Go to keep going" }
    // The app's own retries keep hammering the same walled model, so re-point
    // the chat at it before every event, exactly as the burst looked live.
    chat(f, "ses_burst", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("b1", "ses_burst", wall))
    chat(f, "ses_burst", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("b2", "ses_burst", wall))
    chat(f, "ses_burst", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("b3", "ses_burst", wall))
    await sleep(10)
    expect(f.shared.failures.count).toBe(1)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")).toHaveLength(0)
    // A genuinely different failure still counts toward the threshold.
    chat(f, "ses_burst", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(failed("b4", "ses_burst", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(f.shared.failures.count).toBe(2)
  })

  test("repeated OpenCode walls double that chat's lane cooldown", async () => {    const f = fixture()
    const wall = { status: 429, message: "Free usage limit reached. Subscribe to OpenCode Go to keep going" }
    chat(f, "ses_esc", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("e1", "ses_esc", wall))
    await sleep(10)
    const first = f.shared.providers.get("ses_esc:opencode")! - Date.now()
    chat(f, "ses_esc", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("e2", "ses_esc", wall))
    await sleep(10)
    const second = f.shared.providers.get("ses_esc:opencode")! - Date.now()
    chat(f, "ses_esc", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("e3", "ses_esc", wall))
    await sleep(10)
    const third = f.shared.providers.get("ses_esc:opencode")! - Date.now()
    expect(first).toBeGreaterThan(50 * 60_000)
    expect(second).toBeGreaterThan(first + 50 * 60_000)
    expect(third).toBeGreaterThan(second + 50 * 60_000)
    expect(third).toBeLessThan(241 * 60_000)
  })

  test("status shows a chat-scoped cooldown, not just global ones", async () => {
    const f = fixture()
    chat(f, "ses_vis", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(
      failed("vis", "ses_vis", { status: 429, message: "Free usage limit reached. Subscribe to OpenCode Go to keep going" }),
    )
    await sleep(10)
    expect(f.engine.status()).toContain("chat ses_vis: opencode cooling")
  })

  test("still switches when every candidate is cooling", async () => {
    const f = fixture()
    chat(f, "ses_all", { providerID: "openrouter", id: "openrouter/free" })
    const until = Date.now() + 10 * 60_000
    for (const ref of FALLBACKS) f.shared.providers.set(ref.providerID, until)
    await f.engine.onEvent(failed("all", "ses_all", { status: 429, message: "free-models-per-day" }))
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(f.switches[0].model.providerID).not.toBe("openrouter")
    expect(f.synthetic.some((x) => /Recovered:/.test(x.text))).toBe(true)
  })

  test("a spent switch budget still moves the chat off a dead daily-capped model", async () => {
    const f = fixture()
    chat(f, "ses_dead", { providerID: "openrouter", id: "openrouter/free" })
    const now = Date.now()
    f.shared.sessions.set("ses_dead", { blocked: false, recoveries: 3, switches: [now - 3000, now - 2000, now - 1000] })
    await f.engine.onEvent(
      failed("dead", "ses_dead", {
        status: 429,
        message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
      }),
    )
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(fmt(f.switches[0].model)).not.toContain("openrouter/")
    expect(f.synthetic.some((x) => /Recovered:/.test(x.text))).toBe(true)
  })

  test("a spent switch budget still pauses on an ordinary rate limit", async () => {
    const f = fixture()
    chat(f, "ses_busy", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    const now = Date.now()
    f.shared.sessions.set("ses_busy", { blocked: false, recoveries: 3, switches: [now - 3000, now - 2000, now - 1000] })
    await f.engine.onEvent(failed("busy", "ses_busy", { status: 429, message: "Too many requests" }))
    await sleep(10)
    expect(f.switches).toHaveLength(0)
    expect(f.synthetic.some((x) => /holding here/.test(x.text))).toBe(true)
  })

  test("a chat that fails slower than the window keeps recovering", async () => {
    const f = fixture()
    chat(f, "ses_slow", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    const old = Date.now() - 6 * 60_000
    f.shared.sessions.set("ses_slow", { blocked: false, recoveries: 3, switches: [old, old, old] })
    await f.engine.onEvent(failed("slow", "ses_slow", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("a Kimi alias failure cools the canonical Kimi and moves off it", async () => {
    const f = fixture()
    chat(f, "ses_alias", { providerID: "nvidia", id: "moonshotai/kimi-k3.1-pro" })
    await f.engine.onEvent(failed("alias", "ses_alias", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(f.shared.models.has("nvidia/kimi-k3.1-pro")).toBe(true)
    expect(f.shared.lastFailures.has("nvidia/kimi-k3.1-pro")).toBe(true)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("a model that keeps failing gets a longer cooldown", async () => {
    const f = fixture()
    chat(f, "ses_rep", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(failed("rep1", "ses_rep", { status: 503, message: "Service temporarily overloaded" }))
    const first = f.shared.models.get("nvidia/kimi-k3.1-pro")! - Date.now()
    chat(f, "ses_rep", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(failed("rep2", "ses_rep", { status: 503, message: "Service temporarily overloaded" }))
    const second = f.shared.models.get("nvidia/kimi-k3.1-pro")! - Date.now()
    expect(first).toBeGreaterThan(4 * 60_000)
    expect(second).toBeGreaterThan(first + 60_000)
  })

  test("two NVIDIA models failing within five minutes keep chats on the healthy NVIDIA sibling", async () => {
    const f = fixture()
    chat(f, "ses_nk", { providerID: "nvidia", id: "moonshotai/kimi-k3.1-pro" })
    chat(f, "ses_ng", { providerID: "nvidia", id: "glm-5.3-flash" })

    await f.engine.onEvent(
      failed("nk", "ses_nk", {
        type: "provider.transport",
        message: "ECONNRESET: The socket connection was closed unexpectedly.",
      }),
    )
    await sleep(10)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(f.shared.providers.has("nvidia")).toBe(false)

    await f.engine.onEvent(
      failed("ng", "ses_ng", {
        type: "provider.transport",
        message: "Timed out waiting for response headers",
      }),
    )
    await sleep(10)
    // Qwen is not cooling, so a provider-wide cooldown would wrongly push both
    // chats onto the exhausted free lanes while a live NVIDIA model answers.
    expect(f.shared.providers.has("nvidia")).toBe(false)
    expect(fmt(f.switches[1].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("a DNS lookup failure cools the whole provider instead of bouncing to its siblings", async () => {
    const f = fixture()
    chat(f, "ses_dns", { providerID: "nvidia", id: "glm-5.3-flash" })
    await f.engine.onEvent(
      failed("dns", "ses_dns", {
        type: "provider.transport",
        message:
          "Can't reach integrate.api.nvidia.com. Check the network connection. (getaddrinfo ENOTFOUND integrate.api.nvidia.com)",
      }),
    )
    await sleep(10)
    expect(f.shared.providers.get("nvidia")! - Date.now()).toBeGreaterThan(90_000)
    // Every NVIDIA model shares the same unresolved host, so the chat must
    // move to another provider rather than try another NVIDIA sibling.
    expect(fmt(f.switches[0].model)).toBe("opencode/deepseek-v4.1-flash-free")
  })

  test("NVIDIA cools as a provider only when every fallback on it is cooling", async () => {
    const f = fixture()
    const now = Date.now()
    for (const ref of FALLBACKS) {
      if (ref.providerID === "nvidia" && fmt(ref) !== "nvidia/kimi-k3.1-pro") {
        f.shared.models.set(fmt(ref), now + 3 * 60_000)
      }
    }
    f.shared.lastFailures.set("nvidia/laguna-xs-2.1", { at: now - 60_000, streak: 1 })
    chat(f, "ses_last", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(
      failed("last", "ses_last", { type: "provider.transport", message: "Timed out waiting for response headers" }),
    )
    await sleep(10)
    expect(f.shared.providers.get("nvidia")! - Date.now()).toBeGreaterThan(90_000)
  })

  test("retryForever keeps a held chat retrying its own model past five failures", async () => {
    const f = fixture()
    f.shared.policies.set("ses_hold", { fallback: false, retryForever: true })
    chat(f, "ses_hold", { providerID: "nvidia", id: "kimi-k3.1-pro" })

    for (let i = 1; i <= 5; i++) {
      await f.engine.onEvent(failed("hold-" + i, "ses_hold", { status: 429, message: "Too Many Requests" }))
      const pending = f.shared.pending.get("ses_hold")
      if (i < 5 && pending) {
        clearTimeout(pending.timer)
        f.shared.pending.delete("ses_hold")
      }
      if (i === 5) expect(pending).toBeDefined()
    }

    expect(f.synthetic.some((x) => /stopped retrying/.test(x.text))).toBe(false)
    expect(f.infos.get("ses_hold").model).toEqual({ providerID: "nvidia", id: "kimi-k3.1-pro" })
    const pending = f.shared.pending.get("ses_hold")
    if (pending) clearTimeout(pending.timer)
    f.shared.pending.delete("ses_hold")
  })

  test("retryForever does not loop on Unsupported Media Type", async () => {
    const f = fixture()
    f.shared.policies.set("ses_hold", { fallback: false, retryForever: true })
    chat(f, "ses_hold", { providerID: "nvidia", id: "kimi-k3.1-pro" })

    await f.engine.onEvent(
      failed("hold-415", "ses_hold", { type: "provider.invalid-request", status: 415, message: "Unsupported Media Type" }),
    )
    await sleep(10)

    expect(f.shared.pending.has("ses_hold")).toBe(false)
    expect(f.prompts).toHaveLength(0)
    expect(f.switches).toHaveLength(0)
  })

  test("a non-owning instance does not consume the failure before the owning one", async () => {
    const owner = fixture()
    chat(owner, "ses_owned", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    // Same process, different location: it shares state but must not act.
    const outsider = fixture(0, "C:/other", owner.shared)
    const event = failed("shared-event", "ses_owned", { status: 429, message: "rate limit" })

    await outsider.engine.onEvent(event)
    await owner.engine.onEvent(event)
    await sleep(10)

    expect(outsider.switches).toHaveLength(0)
    expect(owner.switches).toHaveLength(1)
    expect(fmt(owner.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("does nothing after Stop, including a later error event", async () => {
    const f = fixture()
    chat(f, "ses_stop", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent({ id: "int", type: "session.execution.interrupted", data: { sessionID: "ses_stop", reason: "user" } })
    await f.engine.onEvent(failed("fail-after-stop", "ses_stop", { status: 429, message: "rate limit" }))
    await sleep(10)
    expect(f.switches).toHaveLength(0)
    expect(f.prompts).toHaveLength(0)
    expect(f.synthetic).toHaveLength(0)
    expect(f.shared.failures.count).toBe(0)
  })

  test("a genuine new prompt cancels a pending automatic Continue", async () => {
    const f = fixture(40)
    chat(f, "ses_pending", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("pending-failure", "ses_pending", { status: 429, message: "rate limit" }))
    expect(f.switches).toHaveLength(1)
    f.engine.onInbox({ data: { sessionID: "ses_pending", item: { type: "user", payload: { metadata: { source: "user" } } } } })
    await sleep(60)
    expect(f.prompts).toHaveLength(0)
  })

  test("a turn started by the user cancels the delayed Continue", async () => {
    const f = fixture(40)
    chat(f, "ses_started", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    await f.engine.onEvent(failed("started-failure", "ses_started", { status: 429, message: "rate limit" }))
    await f.engine.onEvent({ id: "started", type: "session.execution.started", data: { sessionID: "ses_started" } })
    await sleep(60)
    expect(f.prompts).toHaveLength(0)
  })

  test("compacts and stays on the alternative model after content screening", async () => {
    const f = fixture()
    chat(f, "ses_refusal", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    f.infos.get("ses_refusal").title = "Existing project"
    await f.engine.onEvent(failed("refusal", "ses_refusal", { type: "provider.invalid-request", message: "input rejected by content safety screening" }))
    expect(fmt(f.switches[0].model)).toBe("opencode/deepseek-v4.1-flash-free")
    expect(f.compactions).toHaveLength(1)
    expect(f.prompts).toHaveLength(0)
    expect(f.created).toHaveLength(0)
    expect(f.synthetic[0].text).toContain("continuing in this same chat with opencode/deepseek-v4.1-flash-free")
    expect(f.shared.models.get("ses_refusal:nvidia/kimi-k3.1-pro")! - Date.now()).toBeGreaterThan(50 * 60_000)

    await f.engine.onEvent({ id: "compacted", type: "session.compaction.ended", data: { sessionID: "ses_refusal" } })
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(f.infos.get("ses_refusal").model).toEqual({ providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    expect(f.prompts).toHaveLength(1)
    expect(f.prompts[0].sessionID).toBe("ses_refusal")
    expect(f.prompts[0].text).toBe(CONTINUE_TEXT)
    expect(f.created).toHaveLength(0)
    expect(f.shared.failures.count).toBe(1)
    expect(f.synthetic.some((x) => x.text.includes("Continuing in this same chat with opencode/deepseek-v4.1-flash-free"))).toBe(true)
  })

  test("a clean continuation handoff does not start on the refusing model", async () => {
    const f = fixture()
    chat(f, "ses_refusal", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    f.infos.get("ses_refusal").title = "Existing project"
    await f.engine.onEvent(failed("refusal", "ses_refusal", { type: "provider.invalid-request", message: "input rejected by content safety screening" }))
    await f.engine.onEvent({ id: "compact-failed", type: "session.compaction.failed", data: { sessionID: "ses_refusal", error: { message: "quota exceeded" } } })
    expect(f.created).toHaveLength(1)
    expect(f.created[0].title).toBe("Existing project - clean continuation")
    expect(fmt(f.created[0].model)).not.toBe("nvidia/kimi-k3.1-pro")
    expect(fmt(f.created[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(f.prompts).toHaveLength(1)
    expect(f.prompts[0].sessionID).toBe("ses_clean")
    expect(f.prompts[0].text).toContain("Do not import, request or resend that history")
    expect(f.prompts[0].text.length).toBeLessThan(1500)
  })

  test("identical congestion errors in two chats count as one report episode", async () => {
    const f = fixture()
    chat(f, "ses_one", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    chat(f, "ses_two", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    const queue = { status: 503, message: 'router policy class "default" queue max_wait_ms limit reached (current=15000, limit=15000)' }
    await f.engine.onEvent(failed("q1", "ses_one", queue))
    await f.engine.onEvent(failed("q2", "ses_two", queue))
    await sleep(10)
    expect(f.shared.failures.count).toBe(1)
    expect(f.switches).toHaveLength(2)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")).toHaveLength(0)
    // A different error still counts toward the threshold.
    chat(f, "ses_three", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.onEvent(failed("q3", "ses_three", { message: "input rejected by content safety screening" }))
    await sleep(10)
    expect(f.shared.failures.count).toBe(2)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")).toHaveLength(0)
  })

  test("different NVIDIA congestion errors on one model across chats are one episode and stay on NVIDIA", async () => {
    const f = fixture()
    chat(f, "ses_e1", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    chat(f, "ses_e2", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    chat(f, "ses_e3", { providerID: "nvidia", id: "kimi-k3.1-pro" })

    await f.engine.onEvent(
      failed("e1", "ses_e1", {
        status: 503,
        message: 'router policy class "default" queue max_wait_ms limit reached (current=15000, limit=15000)',
      }),
    )
    await sleep(10)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")

    await f.engine.onEvent(failed("e2", "ses_e2", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    // The second NVIDIA failure inside ten minutes no longer parks the whole
    // provider: Qwen answers, so this chat goes there instead of the free lane.
    expect(fmt(f.switches[1].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(f.shared.providers.has("nvidia")).toBe(false)
    expect(f.shared.failures.count).toBe(1)

    await f.engine.onEvent(
      failed("e3", "ses_e3", {
        status: 429,
        message: 'Provider request failed with HTTP 429: {"status":429,"title":"Too Many Requests"}',
      }),
    )
    await sleep(10)
    expect(f.shared.failures.count).toBe(1)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-report")).toHaveLength(0)
  })

  test("a plugin instance from another folder cannot take over the chat", async () => {
    const f = fixture()
    chat(f, "ses_foreign", { providerID: "opencode", id: "deepseek-v4.1-flash-free" }, "C:/other-project")
    await f.engine.onEvent(failed("foreign-event", "ses_foreign", { status: 429, message: "rate limit" }))
    await sleep(10)
    expect(f.switches).toHaveLength(0)
    expect(f.prompts).toHaveLength(0)
    expect(f.shared.failures.count).toBe(0)
  })

  test("duplicate delivery of the same event cannot double-continue", async () => {
    const f = fixture()
    chat(f, "ses_duplicate", { providerID: "opencode", id: "deepseek-v4.1-flash-free" })
    const event = failed("same-event", "ses_duplicate", { status: 429, message: "rate limit" })
    await Promise.all([f.engine.onEvent(event), f.engine.onEvent(event)])
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(f.prompts).toHaveLength(1)
  })

  test("Mistral Large 4 and the 404 Nemotron 3 Ultra are out of the fallback list", () => {
    expect(FALLBACKS.some((ref) => fmt(ref) === "nvidia/mistral-large-4-1t-a52b")).toBe(false)
    expect(FALLBACKS.some((ref) => fmt(ref) === "nvidia/nemotron-3-ultra-550b-a55b")).toBe(false)
  })

  test("live NVIDIA models come first, slow/dead NVIDIA models are out, walled lanes sit last", () => {
    expect(FALLBACKS.map(fmt)).toEqual([
      "nvidia/qwen/qwen4-35b-a3b",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "nvidia/laguna-xs-2.1",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "opencode/deepseek-v4.1-flash-free",
      "opencode/nemotron-3.5-lightning-free",
      "openrouter/openrouter/free",
      "agentrouter-deepseek/deepseek-v4.1-flash",
    ])
    for (const dead of ["nvidia/kimi-k3.1-pro", "nvidia/glm-5.3-flash", "nvidia/thinkingmachines/inkling-2-small", "nvidia/thinkingmachines/inkling-2-mini"]) {
      expect(FALLBACKS.map(fmt)).not.toContain(dead)
    }
  })

  test("short names resolve to the intended fallback models", () => {
    expect(fmt(resolveRef("qwen")!)).toBe("nvidia/qwen/qwen4-35b-a3b")
    expect(fmt(resolveRef("lightning")!)).toBe("nvidia/nemotron-3.5-lightning-30b-a3b")
    expect(fmt(resolveRef("laguna")!)).toBe("nvidia/laguna-xs-2.1")
    expect(fmt(resolveRef("nano")!)).toBe("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning")
    expect(fmt(resolveRef("supervl")!)).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b")
    expect(fmt(resolveRef("inkling")!)).toBe("nvidia/thinkingmachines/inkling-2-small")
    expect(fmt(resolveRef("inkling-mini")!)).toBe("nvidia/thinkingmachines/inkling-2-mini")
    expect(fmt(resolveRef("kimi")!)).toBe("nvidia/kimi-k3.1-pro")
    expect(fmt(resolveRef("glm")!)).toBe("nvidia/glm-5.3-flash")
    expect(fmt(resolveRef("deepseek")!)).toBe("opencode/deepseek-v4.1-flash-free")
    expect(fmt(resolveRef("lightning-free")!)).toBe("opencode/nemotron-3.5-lightning-free")
    expect(fmt(resolveRef("nemotron")!)).toBe("nvidia/nemotron-3-ultra-550b-a55b")
    expect(fmt(resolveRef("agentrouter")!)).toBe("agentrouter-deepseek/deepseek-v4.1-flash")
    expect(resolveRef("nonsense")).toBeNull()
  })

  test("an avoided model is skipped for that chat only", () => {
    const f = fixture()
    f.shared.policies.set("ses_avoid", { avoid: [resolveRef("nemotron")!] })
    const picked = pickModel({
      current: { providerID: "nvidia", id: "kimi-k3.1-pro" },
      available: available(),
      models: new Map(),
      providers: new Map(),
      now: Date.now(),
      sessionID: "ses_avoid",
      policy: f.engine.policyOf("ses_avoid"),
    })
    expect(fmt(picked!)).toBe("nvidia/qwen/qwen4-35b-a3b")
    // Another chat with no policy still falls through the global list.
    const other = pickModel({
      current: { providerID: "nvidia", id: "kimi-k3.1-pro" },
      available: available(),
      models: new Map(),
      providers: new Map(),
      now: Date.now(),
      sessionID: "ses_other",
    })
    expect(fmt(other!)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("a chat's own order is tried before the global list", () => {
    const order = [resolveRef("deepseek")!, resolveRef("kimi")!]
    const picked = pickModel({
      current: { providerID: "nvidia", id: "glm-5.3-flash" },
      available: available(),
      models: new Map(),
      providers: new Map(),
      now: Date.now(),
      policy: { order },
    })
    expect(fmt(picked!)).toBe("opencode/deepseek-v4.1-flash-free")
    expect(candidatesFor({ order }).map(fmt).slice(0, 3)).toEqual([
      "opencode/deepseek-v4.1-flash-free",
      "nvidia/kimi-k3.1-pro",
      "nvidia/qwen/qwen4-35b-a3b",
    ])
  })

  test("hold waits on the same model instead of switching to Nemotron", async () => {
    const f = fixture()
    chat(f, "ses_hold", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.setFallback("ses_hold", false)
    await f.engine.onEvent(failed("hold1", "ses_hold", { message: "ECONNRESET: socket closed" }))
    expect(f.switches).toHaveLength(0)
    expect(f.shared.pending.has("ses_hold")).toBe(true)
    expect(f.synthetic.some((x) => /keeping this chat on nvidia\/kimi-k3\.1-pro/.test(x.text))).toBe(true)
    expect(f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-continue")).toHaveLength(0)
    // Cancel the scheduled retry so the test does not wait out the cooldown.
    await f.engine.onEvent({ id: "hold-stop", type: "session.execution.interrupted", data: { sessionID: "ses_hold" } })
    expect(f.shared.pending.has("ses_hold")).toBe(false)
  })

  test("global fallback off keeps every chat on its model and asks for help after 3 retries", async () => {
    const f = fixture()
    chat(f, "ses_g", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    await f.engine.setGlobalFallback(false)
    expect(f.shared.fallbackEnabled).toBe(false)
    for (let i = 1; i <= 5; i++) {
      // Each retry is a fresh pending slot: cancel the timer before re-failing.
      const pending = f.shared.pending.get("ses_g")
      if (pending) clearTimeout(pending.timer)
      f.shared.pending.delete("ses_g")
      await f.engine.onEvent(failed("g" + i, "ses_g", { status: 503, message: "Service temporarily overloaded" }))
    }
    expect(f.switches).toHaveLength(0)
    const help = f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-help")
    expect(help).toHaveLength(1)
    expect(help[0].sessionID).toBe("ses_report")
    expect(help[0].text).toContain("fallback is OFF")
    expect(help[0].text).toContain("Retry the same model")
    expect(help[0].text).toContain("Switch that chat to another model")
    expect(f.synthetic.some((x) => /stopped retrying/.test(x.text))).toBe(true)
  })

  test("hold still moves a missing model and an avoided current model", async () => {
    const f = fixture()
    chat(f, "ses_gone", { providerID: "nvidia", id: "mistral-large-4-1t-a52b" })
    await f.engine.setFallback("ses_gone", false)
    await f.engine.onEvent(failed("gone1", "ses_gone", { status: 404, message: "404 page not found" }))
    await sleep(10)
    expect(f.switches).toHaveLength(1)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")

    chat(f, "ses_avoided", { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" })
    await f.engine.setAvoid("ses_avoided", ["nemotron"])
    await f.engine.onEvent(failed("avoid1", "ses_avoided", { status: 503, message: "Service temporarily overloaded" }))
    await sleep(10)
    expect(f.switches).toHaveLength(2)
    expect(fmt(f.switches[1].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("an avoided current model is fixed before the queued message runs", async () => {
    const f = fixture()
    chat(f, "ses_move", { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" })
    await f.engine.setAvoid("ses_move", ["nemotron"])
    await f.engine.onEvent({
      id: "inbox1",
      type: "session.inbox.enqueued",
      location: { directory: "C:/work" },
      data: { sessionID: "ses_move", item: { type: "user", payload: { metadata: {} } } },
    })
    expect(f.switches).toHaveLength(1)
    expect(fmt(f.switches[0].model)).toBe("nvidia/qwen/qwen4-35b-a3b")
  })

  test("desktop panel snapshot and switches stay in sync with policy rules", async () => {
    const f = fixture()
    chat(f, "ses_panel", { providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" })
    await f.engine.toggleAvoid("ses_panel", "nemotron", true)
    await f.engine.setFallback("ses_panel", false)
    await f.engine.preferFirst("ses_panel", "glm")
    const snap = f.engine.snapshot("ses_panel")
    expect(snap.fallbackEnabled).toBe(true)
    expect(snap.chatHold).toBe(true)
    expect(snap.chatFallback).toBe(false)
    expect(snap.chatFollowsGlobal).toBe(false)
    expect(snap.avoid).toContain("nvidia/nemotron-3-ultra-550b-a55b")
    expect(snap.order[0]).toBe("nvidia/glm-5.3-flash")
    expect(snap.effective[0]).toBe("nvidia/glm-5.3-flash")
    expect(snap.effective).not.toContain("nvidia/nemotron-3-ultra-550b-a55b")
    expect(snap.choices.map((c) => c.name)).toContain("nemotron")
    await f.engine.toggleAvoid("ses_panel", "nemotron", false)
    await f.engine.preferFirst("ses_panel", null)
    await f.engine.setFallback("ses_panel", undefined)
    const after = f.engine.snapshot("ses_panel")
    expect(after.chatFollowsGlobal).toBe(true)
    expect(after.chatFallback).toBe(true)
    expect(after.order).toHaveLength(0)
    expect(after.avoid).toHaveLength(0)
  })

  test("a chat can rank its own rescue order from the panel", async () => {
    const f = fixture()
    chat(f, "ses_rank", { providerID: "nvidia", id: "glm-5.3-flash" })
    await f.engine.setOrder("ses_rank", ["lightning", "qwen", "glm"])
    const snap = f.engine.snapshot("ses_rank")
    expect(snap.order).toEqual([
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "nvidia/qwen/qwen4-35b-a3b",
      "nvidia/glm-5.3-flash",
    ])
    expect(snap.effective.slice(0, 3)).toEqual(snap.order)
    // Trying one model first keeps the rest of the ranking behind it.
    await f.engine.preferFirst("ses_rank", "kimi")
    expect(f.engine.snapshot("ses_rank").order).toEqual([
      "nvidia/kimi-k3.1-pro",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "nvidia/qwen/qwen4-35b-a3b",
      "nvidia/glm-5.3-flash",
    ])
    await f.engine.setOrder("ses_rank", [])
    expect(f.engine.snapshot("ses_rank").order).toHaveLength(0)
  })

  test("saved object-shaped avoid and order rules survive reload", async () => {
    const path = process.env.RESCUE_POLICY_PATH!
    const saved = process.env.RESCUE_POLICY_PATH
    try {
      fs.mkdirSync(join(tmpdir(), "opencode"), { recursive: true })
      fs.writeFileSync(
        path,
        JSON.stringify({
          fallbackEnabled: true,
          chats: {
            ses_roundtrip: {
              fallback: false,
              retryForever: true,
              avoid: [{ providerID: "nvidia", id: "nemotron-3-ultra-550b-a55b" }],
              order: [{ providerID: "nvidia", id: "glm-5.3-flash" }],
            },
          },
        }),
      )
      const f = fixture()
      await f.engine.loadPolicies()
      const policy = f.engine.policyOf("ses_roundtrip")
      expect(policy.fallback).toBe(false)
      expect(policy.retryForever).toBe(true)
      expect((policy.avoid ?? []).map(fmt)).toEqual(["nvidia/nemotron-3-ultra-550b-a55b"])
      expect((policy.order ?? []).map(fmt)).toEqual(["nvidia/glm-5.3-flash"])
      const snap = f.engine.snapshot("ses_roundtrip")
      expect(snap.avoid).toEqual(["nvidia/nemotron-3-ultra-550b-a55b"])
      expect(snap.effective[0]).toBe("nvidia/glm-5.3-flash")
      expect(snap.effective).not.toContain("nvidia/nemotron-3-ultra-550b-a55b")
    } finally {
      if (saved) process.env.RESCUE_POLICY_PATH = saved
      try {
        fs.rmSync(path, { force: true })
      } catch {}
    }
  })

  test("/rescue retry sends Continue even when the chat was busy earlier", async () => {
    const f = fixture()
    chat(f, "ses_retry", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    const reply = await f.engine.retrySession("ses_retry", "C:/work")
    expect(reply).toContain("retrying this chat")
    await sleep(520)
    const sent = f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-continue")
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toBe(CONTINUE_TEXT)
    expect(sent[0].delivery).toBe("queue")
  })

  test("/rescue use switches the model and sends Continue on a previously busy chat", async () => {
    const f = fixture()
    chat(f, "ses_use", { providerID: "nvidia", id: "kimi-k3.1-pro" })
    const reply = await f.engine.useModel("ses_use", "C:/work", "openrouter")
    expect(reply).toContain("openrouter/openrouter/free")
    expect(fmt(f.switches[0].model)).toBe("openrouter/openrouter/free")
    await sleep(620)
    const sent = f.prompts.filter((x) => x.metadata?.source === "opencode-rescue-continue")
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toBe(CONTINUE_TEXT)
  })
})

