import { render } from "solid-js/web"
import { createSignal } from "solid-js"
import { Command, Slot } from "@opencode/plugin/gui"
import plugin from "../src/gui"

// Drives the real gui.tsx against a fake host, in a real browser DOM, and
// prints one line per check. No microphone and no OpenCode server involved:
// the RPC is scripted, so the button's states and text handling are what is
// being tested.
const out = document.getElementById("out") as HTMLElement
const rows: { ok: boolean; text: string }[] = []

function check(name: string, ok: boolean, detail = "") {
  rows.push({ ok, text: name + (detail ? " — " + detail : "") })
  out.innerHTML = rows
    .map((row) => `<div class="${row.ok ? "pass" : "fail"}">${row.ok ? "PASS" : "FAIL"} ${row.text}</div>`)
    .join("")
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const micButton = () => document.querySelector('button[aria-label="Dictate: click, speak, click again"]') as HTMLButtonElement | null
const stopButton = () => document.querySelector('button[aria-label="Stop and put the words in the message box"]') as HTMLButtonElement | null

const [draft, setDraft] = createSignal("")
const inserted: string[] = []
const toasts: any[] = []
const calls: string[] = []
const commands: any[] = []
const slots: any[] = []
let focused = 0
let hasSession = true
let stopReply: any = { ok: true, text: "Add a column called engagement rate", ms: 120, error: "" }

const composer = {
  text: () => draft(),
  insert: (text: string) => {
    inserted.push(text)
    setDraft(draft() + text)
  },
  setText: (text: string) => setDraft(text),
  focus: () => { focused++ },
  delivery: () => "send",
}

const ctx: any = {
  sessions: { current: () => (hasSession ? { id: "s1", directory: "C:\\work" } : null) },
  screen: { current: () => (hasSession ? { composer } : null) },
  toast: { show: (toast: any) => toasts.push(toast) },
  client: {
    rpc: () => ({
      dictation: async (input: any) => {
        calls.push(input.action)
        if (input.action === "start") return { ok: true, text: "", ms: 100, error: "" }
        if (input.action === "cancel") return { ok: true, text: "", ms: 100, error: "" }
        return stopReply
      },
    }),
  },
  add: (registry: any, definition: any) => {
    if (registry === Slot) slots.push(definition)
    else if (registry === Command) commands.push(definition)
  },
}

async function run() {
  plugin.setup(ctx)
  check("setup registers one slot", slots.length === 1, slots[0]?.at ?? "none")
  check("setup registers two commands", commands.length === 2, commands.map((c) => c.id).join(", "))

  render(() => slots[0].render({}), document.getElementById("slot") as HTMLElement)
  await sleep(900) // the button measures its anchor on mount

  check("microphone button renders", !!micButton(), micButton()?.getAttribute("title") ?? "not found")
  const button = micButton()
  if (!button) {
    document.title = "FAIL"
    return
  }
  const holder = button.parentElement as HTMLElement
  const sendRect = (document.getElementById("send") as HTMLElement).getBoundingClientRect()
  const wantRight = Math.round(window.innerWidth - sendRect.left + 8) + "px"
  const wantTop = Math.round(sendRect.top + sendRect.height / 2 - 14) + "px"
  check(
    "button sits just left of the send arrow",
    holder.style.position === "fixed" && holder.style.right === wantRight && holder.style.top === wantTop,
    `got ${holder.style.right},${holder.style.top} want ${wantRight},${wantTop}`,
  )

  button.click()
  await sleep(80)
  check("first click starts a dictation", calls[0] === "start", calls.join(","))
  check("button becomes a red stop control", !!stopButton())
  check("timer is visible while recording", document.body.textContent?.includes("0:0") ?? false)

  setDraft("Please")
  ;(stopButton() as HTMLButtonElement).click()
  await sleep(200)
  check("second click stops", calls[1] === "stop", calls.join(","))
  check("text is inserted with a separating space", inserted[0] === " Add a column called engagement rate", JSON.stringify(inserted[0] ?? ""))
  check("draft keeps what was typed", draft() === "Please Add a column called engagement rate", draft())
  check("message box is focused afterwards", focused === 1)
  check("button is back to idle", !!micButton())

  // Empty draft: no leading space.
  setDraft("")
  ;(micButton() as HTMLButtonElement).click()
  await sleep(60)
  stopReply = { ok: true, text: "Second line", ms: 90, error: "" }
  ;(stopButton() as HTMLButtonElement).click()
  await sleep(200)
  check("empty draft gets no leading space", inserted[1] === "Second line", JSON.stringify(inserted[1] ?? ""))

  // Nothing heard.
  stopReply = { ok: false, text: "", ms: 80, error: "no-speech" }
  ;(micButton() as HTMLButtonElement).click()
  await sleep(60)
  ;(stopButton() as HTMLButtonElement).click()
  await sleep(200)
  check("no speech shows a toast and inserts nothing", inserted.length === 2 && toasts.some((t) => t.title === "I didn't catch that"))

  // Engine error.
  stopReply = { ok: false, text: "", ms: 80, error: "microphone unplugged" }
  ;(micButton() as HTMLButtonElement).click()
  await sleep(60)
  ;(stopButton() as HTMLButtonElement).click()
  await sleep(200)
  check("engine failure is reported", toasts.some((t) => t.title === "Voice input failed" && /unplugged/.test(t.description)))

  // Cancel from the palette command.
  const before = calls.length
  ;(micButton() as HTMLButtonElement).click()
  await sleep(60)
  commands[1].run()
  await sleep(60)
  check("cancel command stops without transcribing", calls[before] === "start" && calls[before + 1] === "cancel" && !!micButton())

  // No chat open.
  hasSession = false
  const toastCount = toasts.length
  commands[0].run()
  await sleep(60)
  check("no chat open explains itself", toasts.length === toastCount + 1 && toasts[toasts.length - 1].title === "Open a chat first")
  await sleep(700)
  check("button hides with no chat", !micButton())

  const failures = rows.filter((row) => !row.ok).length
  document.title = failures === 0 ? "PASS" : "FAIL"
  const summary = document.createElement("h2")
  summary.textContent = failures === 0 ? `All ${rows.length} checks passed` : `${failures} of ${rows.length} checks failed`
  out.prepend(summary)
}

void run()
