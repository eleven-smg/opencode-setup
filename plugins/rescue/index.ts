import { Plugin } from "@opencode/plugin"
import { RescueEngine, newSharedState, type RescueOptions, type SharedState } from "./engine"
import { SHORT_NAMES } from "./core"
import { RescueRpc } from "./rpc"
import defaults from "./options.json" with { type: "json" }

const SHARED_KEY = "__opencodeRescueV1"

const MODEL_NAMES = Object.keys(SHORT_NAMES).join(", ")

const HELP = [
  "Rescue commands:",
  "/rescue status - cooldowns and this chat's fallback order",
  "/rescue pause | /rescue resume - stop or start automatic recovery everywhere",
  "/rescue reset - clear cooldowns and the failure streak",
  "/rescue fallback on|off - automatic switching everywhere (off = every chat keeps retrying its own model)",
  "/rescue hold | /rescue hold off - this one chat waits and retries its own model instead of switching",
  `/rescue avoid <model> | /rescue avoid off - never move this chat to that model (${MODEL_NAMES})`,
  `/rescue order <model>,<model>,... | /rescue order off - this chat's own fallback order (${MODEL_NAMES})`,
  "/rescue retry - clear this chat's cooldowns and continue now",
  `/rescue use <model> - switch this chat to a chosen model now (${MODEL_NAMES})`,
  "/rescue policy - show this chat's rules",
].join("\n")

export default Plugin.define({
  id: "rescue",
  async setup(ctx: any) {
    const root = globalThis as any
    const shared: SharedState = root[SHARED_KEY] ??= newSharedState()
    // Hot reloads keep the process-wide state. Add fields introduced by newer
    // builds instead of letting an older saved shape break prompt admission.
    shared.compactions ??= new Map()
    shared.pending ??= new Map()
    shared.sessions ??= new Map()
    shared.policies ??= new Map()
    shared.models ??= new Map()
    shared.providers ??= new Map()
    shared.processed ??= new Map()
    shared.failures ??= { count: 0, reported: false, entries: [] }
    shared.sequence ??= 0
    const options: RescueOptions = {
      reportSessionID: String(ctx.options?.reportSessionID ?? defaults.reportSessionID),
      reportDirectory: String(ctx.options?.reportDirectory ?? defaults.reportDirectory ?? ctx.location.directory),
      failureThreshold: Math.max(1, Number(ctx.options?.failureThreshold ?? defaults.failureThreshold ?? 3)),
      continueDelayMs: Math.max(0, Number(ctx.options?.continueDelayMs ?? defaults.continueDelayMs ?? 2_000)),
      maxRecoveriesPerSession: Math.max(1, Number(ctx.options?.maxRecoveriesPerSession ?? defaults.maxRecoveriesPerSession ?? 3)),
      fallbackEnabled: (ctx.options?.fallbackEnabled ?? defaults.fallbackEnabled ?? true) !== false,
    }
    shared.fallbackEnabled ??= options.fallbackEnabled
    const engine = new RescueEngine(ctx, options, shared)
    await engine.loadPolicies()

    // Server side of the desktop dropdown (plugins/rescue/gui-experimental.cjs).
    await ctx.rpc.register(RescueRpc, {
      status: async (input: any) => engine.snapshot(String(input?.sessionID ?? "")),
      set: async (input: any) => {
        const id = String(input?.sessionID ?? "")
        const action = String(input?.action ?? "")
        const value = String(input?.value ?? "")
        const directory = String(input?.directory ?? ctx.location?.directory ?? "")
        if (action === "fallback-on") await engine.setGlobalFallback(true)
        else if (action === "fallback-off") await engine.setGlobalFallback(false)
        else if (action === "chat-allow") await engine.setFallback(id, true)
        else if (action === "chat-hold-on") await engine.setFallback(id, false)
        else if (action === "chat-follow") await engine.setFallback(id, undefined)
        else if (action === "avoid-add") await engine.toggleAvoid(id, value, true)
        else if (action === "avoid-remove") await engine.toggleAvoid(id, value, false)
        else if (action === "prefer") await engine.preferFirst(id, value)
        else if (action === "prefer-clear") await engine.preferFirst(id, null)
        else if (action === "order")
          await engine.setOrder(
            id,
            value
              ? value
                  .split(",")
                  .map((name) => name.trim())
                  .filter(Boolean)
              : [],
          )
        else if (action === "pause") {
          shared.paused = true
          for (const pending of shared.pending.values()) clearTimeout(pending.timer)
          shared.pending.clear()
        } else if (action === "resume") shared.paused = false
        else if (action === "reset") {
          shared.models.clear()
          shared.providers.clear()
          shared.failures = { count: 0, reported: false, entries: [] }
          shared.sessions.clear()
          shared.reportInFlight = false
        } else if (action === "retry") await engine.retrySession(id, directory)
        else if (action === "use") await engine.useModel(id, directory, value)
        return engine.snapshot(id)
      },
    })

    // No prompt hook. Rescue only listens to events, so it cannot reject or
    // alter anything the user sends.

    const splitNames = (rest: string[]): string[] =>
      rest
        .flatMap((part) => String(part).split(/[,\s]+/))
        .map((part) => part.trim())
        .filter(Boolean)

    const action = async (sessionID: string, value: string, rest: string[] = []): Promise<string> => {
      const verb = String(value ?? "status").trim().toLowerCase()
      const names = splitNames(rest)
      const off = names.length >= 1 && names[0].toLowerCase() === "off"
      const on = names.length >= 1 && names[0].toLowerCase() === "on"
      const directory = String(ctx.location?.directory ?? "")
      if (verb === "pause") {
        shared.paused = true
        for (const pending of shared.pending.values()) clearTimeout(pending.timer)
        shared.pending.clear()
      } else if (verb === "resume") {
        shared.paused = false
      } else if (verb === "reset") {
        shared.models.clear()
        shared.providers.clear()
        shared.failures = { count: 0, reported: false, entries: [] }
        shared.sessions.clear()
        shared.reportInFlight = false
      } else if (verb === "fallback") {
        if (on) await engine.setGlobalFallback(true)
        else if (off) await engine.setGlobalFallback(false)
      } else if (verb === "hold" && sessionID) {
        // Per-chat: hold means this chat never switches away. `hold off` clears
        // the override so the chat follows the global switch again.
        await engine.setFallback(sessionID, off ? undefined : false)
      } else if (verb === "avoid" && sessionID) {
        const message = await engine.setAvoid(sessionID, off ? [] : names)
        if (message.startsWith("Unknown model")) return message
      } else if (verb === "order" && sessionID) {
        const message = await engine.setOrder(sessionID, off ? [] : names)
        if (message.startsWith("Unknown model")) return message
      } else if (verb === "retry" && sessionID) {
        return engine.retrySession(sessionID, directory)
      } else if (verb === "use" && sessionID) {
        if (!names.length) return `Use /rescue use <model>. Models: ${MODEL_NAMES}`
        return engine.useModel(sessionID, directory, names[0])
      }
      return engine.status(sessionID || undefined)
    }

    await ctx.command.transform((editor: any) => {
      editor.add({
        name: "rescue",
        description:
          "Automatic failure recovery: status | pause | resume | reset | fallback on|off | hold [off] | avoid <model>|off | order <models>|off | retry | use <model> | policy",
        execute: async ({ sessionID, prompt }: any) => {
          const parts = String(prompt?.text ?? "status")
            .trim()
            .split(/\s+/)
            .filter(Boolean)
          const verb = (parts.shift() ?? "status").toLowerCase()
          const known = ["status", "pause", "resume", "reset", "fallback", "hold", "avoid", "order", "retry", "use", "policy"]
          if (!known.includes(verb)) {
            await ctx.session.synthetic({ sessionID, text: HELP }).catch(() => {})
            return
          }
          const message = await action(sessionID, verb === "policy" ? "status" : verb, parts)
          await ctx.session.synthetic({ sessionID, text: message }).catch(() => {})
        },
      })
    })

    await ctx.tool.transform((editor: any) => {
      editor.add({
        name: "rescue_control",
        description:
          "Inspect or control automatic model recovery. status shows model cooldowns, this chat's fallback order and failure streak; " +
          "pause/resume controls automatic recovery; reset clears cooldowns and the failure streak after a fix; " +
          "fallback with on=false turns automatic switching off everywhere (chats keep retrying their own model and ask for help after 3 failures); " +
          "hold keeps this chat on its own model instead of switching; avoid bans models for this chat; " +
          "order sets this chat's own fallback order; retry clears cooldowns and continues this chat now; use switches this chat to a chosen model.",
        input: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["status", "pause", "resume", "reset", "fallback", "hold", "hold_off", "avoid", "order", "retry", "use", "policy"],
            },
            on: { type: "boolean", description: "For fallback: true turns automatic switching on everywhere, false turns it off." },
            models: {
              type: "array",
              items: { type: "string" },
              description: `Short names: ${MODEL_NAMES}. Omit or pass ["off"] to clear avoid/order; the first name for use.`,
            },
          },
          required: ["action"],
          additionalProperties: false,
        },
        execute: async (input: any, context: any) => {
          const sessionID = String(context?.sessionID ?? "")
          const actionName = String(input?.action ?? "status")
          const models = Array.isArray(input?.models) ? input.models.map(String) : []
          let verb = actionName
          let rest = models
          if (actionName === "hold_off") {
            verb = "hold"
            rest = ["off"]
          }
          if (actionName === "fallback") rest = [input?.on === false ? "off" : "on"]
          return {
            content: await action(sessionID, verb === "policy" ? "status" : verb, rest),
          }
        },
      })
    })

    const controller = new AbortController()
    void (async () => {
      try {
        const events = ctx.event.subscribe({
          signal: controller.signal,
          types: [
            "session.execution.started",
            "session.execution.succeeded",
            "session.execution.failed",
            "session.execution.interrupted",
            "session.inbox.enqueued",
            "session.compaction.ended",
            "session.compaction.failed",
          ],
        })
        for await (const event of events) {
          await engine.onEvent(event).catch((error) => console.error("rescue: event failed", error))
        }
      } catch (error) {
        if (!controller.signal.aborted) console.error("rescue: event subscription ended", error)
      }
    })()

    console.log("rescue: loaded; automatic model switch + Continue, report chat " + options.reportSessionID)
    return () => controller.abort()
  },
})

// build: per-chat fallback rules + global fallback switch + help request
