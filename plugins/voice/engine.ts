import { spawn } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"

export type Reply = { ok: boolean; text: string; ms: number; error: string }

type Run = { code: number | null; out: string; err: string }

const failed = (error: string, ms = 0): Reply => ({ ok: false, text: "", ms, error })

const missing =
  "Hex (the offline dictation app) is not installed. Install it from anoma.ly/hex/windows, then click the microphone again."

// Hex keeps one folder per version and updates by adding a new one, so a
// running copy can be older than the newest command line on disk.
function newestVersion(a: string, b: string) {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0)
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

function installs(): string[] {
  const found: { version: string; exe: string }[] = []
  const appData = process.env.APPDATA
  if (appData) {
    const versions = join(appData, "hex", "versions")
    if (existsSync(versions)) {
      for (const version of readdirSync(versions)) {
        const exe = join(versions, version, "hex.exe")
        if (existsSync(exe)) found.push({ version, exe })
      }
    }
  }
  found.sort((a, b) => newestVersion(b.version, a.version))
  return found.map((entry) => entry.exe)
}

function others(): string[] {
  const out: string[] = []
  const local = process.env.LOCALAPPDATA
  if (local) {
    for (const guess of [join(local, "hex", "hex.exe"), join(local, "Programs", "Hex", "hex.exe")]) {
      if (existsSync(guess)) out.push(guess)
    }
  }
  for (const dir of String(process.env.PATH ?? "").split(";")) {
    const folder = dir.trim()
    if (!folder) continue
    const exe = join(folder, "hex.exe")
    if (existsSync(exe)) out.push(exe)
  }
  return out
}

/** The newest installed Hex, the one a fresh start should run. */
export function findHex(): string | null {
  return installs()[0] ?? others()[0] ?? null
}

/** Newest first, every copy that could be the one running. */
function candidates(): string[] {
  const all = [...installs(), ...others()]
  return all.filter((exe, index) => all.indexOf(exe) === index)
}

function run(exe: string, args: string[], timeout: number): Promise<Run> {
  return new Promise((resolve) => {
    let out = ""
    let err = ""
    let done = false
    const finish = (code: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, out, err })
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    } catch (error: any) {
      resolve({ code: null, out: "", err: String(error?.message ?? error) })
      return
    }

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      finish(null)
    }, timeout)

    child.stdout?.on("data", (chunk) => { out += String(chunk) })
    child.stderr?.on("data", (chunk) => { err += String(chunk) })
    child.on("error", (error: any) => {
      err = err || String(error?.message ?? error)
      finish(null)
    })
    child.on("close", (code) => finish(code))
  })
}

let answering: string | null = null

/** The copy that is actually running, which may not be the newest on disk. */
export async function runningHex(): Promise<string | null> {
  const order = answering && existsSync(answering) ? [answering, ...candidates()] : candidates()
  for (const exe of order.filter((value, index) => order.indexOf(value) === index)) {
    const status = await run(exe, ["status"], 8_000)
    if (status.code === 0) {
      answering = exe
      return exe
    }
  }
  answering = null
  return null
}

const mismatch = (result: Run) => /control version|speaks \d+/i.test(result.err + result.out)

export async function dictate(action: string): Promise<Reply> {
  const started = Date.now()
  const step = action === "stop" || action === "cancel" ? action : "start"

  let exe = await runningHex()

  if (!exe) {
    const newest = findHex()
    if (!newest) return failed(missing, Date.now() - started)
    if (step !== "start") {
      return failed("Hex is not running. Click the microphone to start it again.", Date.now() - started)
    }
    const started_ = await run(newest, ["start"], 60_000)
    if (started_.code !== 0) {
      return failed((started_.err || started_.out || "Hex could not be started.").trim(), Date.now() - started)
    }
    exe = await runningHex()
    if (!exe) return failed("Hex started but did not answer its command line.", Date.now() - started)
  }

  const call = (target: string) => {
    if (step === "stop") {
      // --print brings the text back here instead of pasting it into whichever
      // window has focus. A long clip on a slow laptop takes a while.
      return run(target, ["dictation", "stop", "--print"], 180_000)
    }
    if (step === "cancel") return run(target, ["dictation", "cancel"], 15_000)
    return run(target, ["dictation", "start"], 20_000)
  }

  let result = await call(exe)
  if (mismatch(result)) {
    // A newer Hex started running behind the one we asked. Find it and retry.
    answering = null
    const again = await runningHex()
    if (again && again !== exe) result = await call(again)
  }

  const ms = Date.now() - started

  if (step === "stop") {
    if (result.code === 0) return { ok: true, text: result.out.trim(), ms, error: "" }
    if (result.code === 4) return failed("no-speech", ms)
    if (result.code === 3) return failed("Hex is not running. Click the microphone to start it again.", ms)
    return failed((result.err || result.out || "Hex could not transcribe the recording.").trim().slice(0, 500), ms)
  }

  if (step === "cancel") return { ok: true, text: "", ms, error: "" }

  // Right after Hex launches its keyboard listener is still coming up. That is
  // a few seconds of startup, not a real failure, so the first click waits it out.
  for (let attempt = 0; attempt < 3 && result.code !== 0 && /not listening/i.test(result.err + result.out); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    result = await call(exe)
  }

  if (result.code === 0) return { ok: true, text: "", ms: Date.now() - started, error: "" }
  return failed((result.err || result.out || "Hex could not start recording.").trim().slice(0, 500), Date.now() - started)
}
