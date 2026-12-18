// Run with: bun run tools/selftest.ts
// Exercises the server half without the app: find Hex, start, cancel, and the
// no-speech path. Safe: nothing is pasted because `stop` always uses --print.
import { dictate, findHex } from "../engine"

const log = (label: string, value: unknown) => console.log(label.padEnd(14), JSON.stringify(value))

const exe = findHex()
log("hex", exe ?? "NOT FOUND")
if (!exe) process.exit(1)

log("start", await dictate("start"))
log("cancel", await dictate("cancel"))
log("start2", await dictate("start"))
await new Promise((resolve) => setTimeout(resolve, 1500))
log("stop(silence)", await dictate("stop"))
