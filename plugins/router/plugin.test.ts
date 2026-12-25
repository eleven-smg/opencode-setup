import { describe, expect, mock, test } from "bun:test"
import { CLASSIFIER_MARKER } from "./structured"

// The real plugin modules are provided by the OpenCode runtime; the tests only
// need the tiny define() shims.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (value: any) => value } }))
mock.module("@opencode/plugin/rpc", () => ({ Rpc: { define: (value: any) => value } }))

const { default: plugin } = await import("./index")

type Generated = { model: string; prompt: string }

const validReply = JSON.stringify({
  issues: [
    {
      title: "Mock landing page",
      category: "frontend",
      detail: "Build a landing page",
      sensitive: false,
      pieces: [],
    },
    {
      title: "Mixed request",
      category: "coding",
      detail: "Two jobs",
      sensitive: false,
      pieces: [
        { title: "API", category: "coding", detail: "Build API", sensitive: false },
        { title: "Docs", category: "writing", detail: "Write README", sensitive: false },
      ],
    },
  ],
})

async function makeApp(reply: (ref: string, call: number, prompt: string) => string | Promise<string>) {
  const storage = new Map<string, any>()
  const hooks: Record<string, any[]> = {}
  const tools: Record<string, any> = {}
  const commands: Record<string, any> = {}
  const synthetic: string[] = []
  const calls: Generated[] = []
  let rpc: any = null

  const editor = (bag: Record<string, any>) => ({
    add(definition: any) {
      bag[definition.name] = definition
    },
  })

  const ctx = {
    location: { directory: "C:\\tmp\\router-test" },
    storage: {
      async get(key: string) {
        return storage.get(key)
      },
      async set(key: string, value: any) {
        storage.set(key, value)
      },
    },
    rpc: {
      register(contract: any, impl: any) {
        rpc = { contract, impl }
      },
    },
    command: {
      transform(fn: any) {
        fn(editor(commands))
      },
    },
    tool: {
      transform(fn: any) {
        fn(editor(tools))
      },
    },
    session: {
      async hook(name: string, callback: any) {
        ;(hooks[name] ??= []).push(callback)
      },
      async synthetic(input: any) {
        synthetic.push(String(input?.text ?? ""))
      },
    },
    experimental: {
      generate: {
        async text(input: any) {
          const ref = input.model.providerID + "/" + input.model.id
          const call = calls.length + 1
          calls.push({ model: ref, prompt: String(input.prompt ?? "") })
          return { text: await reply(ref, call, String(input.prompt ?? "")) }
        },
      },
    },
  }

  const cleanup = await plugin.setup(ctx)
  return { hooks, tools, commands, synthetic, calls, storage, get rpc() { return rpc }, cleanup }
}

function parseTool(result: any) {
  return JSON.parse(String(result?.content ?? "{}"))
}

describe("router plugin", () => {
  test("route_task calls the stateless generator with the strict prompt and no session hooks", async () => {
    const app = await makeApp(() => validReply)
    expect(Object.keys(app.hooks)).toHaveLength(1)
    expect(Object.keys(app.hooks)).toEqual(["context"])
    await app.tools.router_control.execute({ action: "on" }, { sessionID: "ses_test" })
    const result = await app.tools.route_task.execute(
      { task: "Build a landing page and write release notes" },
      { sessionID: "ses_test" },
    )
    const plan = parseTool(result)
    expect(plan.debug).toBeUndefined()
    expect(plan.issues.length).toBe(3)
    expect(plan.issues[0].category).toBe("frontend")
    expect(plan.issues[0].model).toBe("nvidia/laguna-xs-2.1")
    expect(plan.issues[1].model).toBe("nvidia/laguna-xs-2.1")
    expect(plan.issues[2].model).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b")
    expect(app.calls[0].model).toBe("nvidia/laguna-xs-2.1")
    expect(app.calls[0].prompt).toContain(CLASSIFIER_MARKER)
    expect(app.calls[0].prompt).toContain('"pieces" is REQUIRED on every issue')
    await app.cleanup()
  })

  test("falls back to the next classifier when the first reply is not valid JSON or schema", async () => {
    const app = await makeApp((ref) => {
      if (ref === "nvidia/laguna-xs-2.1") return "Sure! Here is the plan:\n" + validReply
      return validReply
    })
    await app.tools.router_control.execute({ action: "on" }, { sessionID: "ses_test" })
    const result = await app.tools.route_task.execute({ task: "Build a landing page" }, { sessionID: "ses_test" })
    const plan = parseTool(result)
    expect(plan.debug).toBeUndefined()
    expect(plan.issues.length).toBe(3)
    expect(app.calls.map((c) => c.model)).toEqual(["nvidia/laguna-xs-2.1", "opencode/nemotron-3.5-lightning-free"])
    await app.cleanup()
  })

  test("a reply missing pieces is rejected instead of repaired and falls back", async () => {
    const noPieces = JSON.stringify({
      issues: [
        { title: "README", category: "writing", detail: "Write a README", sensitive: false },
      ],
    })
    const app = await makeApp((ref) => (ref === "nvidia/laguna-xs-2.1" ? noPieces : validReply))
    await app.tools.router_control.execute({ action: "on" }, { sessionID: "ses_test" })
    const result = await app.tools.route_task.execute({ task: "Write docs" }, { sessionID: "ses_test" })
    const plan = parseTool(result)
    expect(plan.debug).toBeUndefined()
    expect(app.calls.map((c) => c.model)).toEqual(["nvidia/laguna-xs-2.1", "opencode/nemotron-3.5-lightning-free"])
    await app.cleanup()
  })

  test("a locked classifier that returns invalid JSON blocks with a clear notice", async () => {
    const app = await makeApp(() => JSON.stringify({ tasks: [] }))
    await app.tools.router_control.execute({ action: "on" }, { sessionID: "ses_test" })
    await app.tools.router_classifier.execute(
      { action: "set", model: "nvidia/laguna-xs-2.1" },
      { sessionID: "ses_test" },
    )
    const result = await app.tools.route_task.execute({ task: "Write docs" }, { sessionID: "ses_test" })
    const plan = parseTool(result)
    expect(plan.blocked).toBe(true)
    expect(plan.notice).toContain("nvidia/laguna-xs-2.1")
    expect(plan.notice).toContain("does not match")
    expect(app.calls.map((c) => c.model)).toEqual(["nvidia/laguna-xs-2.1"])
    expect(app.synthetic.some((text) => text.startsWith("Router: "))).toBe(true)
    await app.cleanup()
  })

  test("all classifiers failing reports every attempt in debug without scraping JSON", async () => {
    const app = await makeApp(() => "not json at all")
    await app.tools.router_control.execute({ action: "on" }, { sessionID: "ses_test" })
    const result = await app.tools.route_task.execute({ task: "Write docs" }, { sessionID: "ses_test" })
    const plan = parseTool(result)
    expect(plan.blocked).toBeUndefined()
    expect(plan.debug).toContain("nvidia/laguna-xs-2.1")
    expect(plan.debug).toContain("opencode/nemotron-3.5-lightning-free")
    expect(plan.debug).toContain("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning")
    expect(plan.issues.length).toBe(1)
    expect(plan.issues[0].instruction).toBe("Write docs")
    await app.cleanup()
  })

  test("router command toggles state and records classifier status", async () => {
    const app = await makeApp(() => validReply)
    await app.commands.router.execute({ prompt: { text: "on" }, sessionID: "ses_cmd" })
    expect(app.synthetic.at(-1)).toBe("Router: ON (quality mode)")
    await app.commands.router.execute({ prompt: { text: "off" }, sessionID: "ses_cmd" })
    expect(app.synthetic.at(-1)).toBe("Router: OFF (quality mode)")
    await app.commands.router.execute({ prompt: { text: "classifier" }, sessionID: "ses_cmd" })
    expect(app.synthetic.at(-1)).toContain("nvidia/laguna-xs-2.1")
    expect(app.synthetic.at(-1)).toContain("opencode/nemotron-3.5-lightning-free")
    await app.cleanup()
  })
})
