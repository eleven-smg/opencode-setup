import { Command, Plugin, Slot } from "@opencode/plugin/gui"
import { Show, createSignal, onCleanup, onMount } from "solid-js"
import { VoiceRpc } from "../../rpc"

type Phase = "idle" | "starting" | "recording" | "stopping"

// A forgotten recording would hold the microphone open, so it stops itself.
const LIMIT_MS = 120_000

const mic = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0" />
    <path d="M12 18v3" />
  </svg>
)

const stop = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="7" y="7" width="10" height="10" rx="2" />
  </svg>
)

export default Plugin.define({
  setup(ctx) {
    const [phase, setPhase] = createSignal<Phase>("idle")
    const [seconds, setSeconds] = createSignal(0)

    let clock: ReturnType<typeof setInterval> | null = null
    let safety: ReturnType<typeof setTimeout> | null = null
    let startedAt = 0

    const toast = (title: string, description: string, variant?: "default" | "success" | "error") => {
      ctx.toast.show({ title, description, variant })
    }

    const clearTimers = () => {
      if (clock) clearInterval(clock)
      if (safety) clearTimeout(safety)
      clock = null
      safety = null
    }

    const clockText = () => {
      const total = seconds()
      return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0")
    }

    const begin = async () => {
      if (!ctx.screen.current()) {
        toast("Open a chat first", "The microphone writes into the message box of the chat on screen.")
        return
      }

      setPhase("starting")
      try {
        const result: any = await ctx.client.rpc(VoiceRpc).dictation({ action: "start" })
        if (!result?.ok) {
          setPhase("idle")
          toast("Can't start the microphone", String(result?.error || "Hex did not answer."), "error")
          return
        }

        startedAt = Date.now()
        setSeconds(0)
        setPhase("recording")
        clock = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 250)
        safety = setTimeout(() => void finish(), LIMIT_MS)
      } catch (error: any) {
        setPhase("idle")
        toast("Can't start the microphone", String(error?.message || error), "error")
      }
    }

    const finish = async () => {
      if (phase() !== "recording") return
      setPhase("stopping")
      clearTimers()

      try {
        const result: any = await ctx.client.rpc(VoiceRpc).dictation({ action: "stop" })
        const text = String(result?.text ?? "").trim()

        if (result?.ok && text) {
          const screen = ctx.screen.current()
          if (!screen) {
            toast("No chat open", "The words were heard but there is no chat on screen: " + text)
            return
          }
          const existing = screen.composer.text()
          const gap = existing.length > 0 && !/[\s\n]$/.test(existing) ? " " : ""
          screen.composer.insert(gap + text)
          screen.composer.focus()
          return
        }

        if (String(result?.error ?? "") === "no-speech") {
          toast("I didn't catch that", "Nothing was heard. Get a little closer to the microphone and click again.")
          return
        }

        toast("Voice input failed", String(result?.error || "Hex could not transcribe the recording."), "error")
      } catch (error: any) {
        toast("Voice input failed", String(error?.message || error), "error")
      } finally {
        setPhase("idle")
      }
    }

    const toggle = () => {
      const current = phase()
      if (current === "idle") void begin()
      else if (current === "recording") void finish()
    }

    const cancel = async () => {
      if (phase() !== "recording") return
      clearTimers()
      setPhase("idle")
      try {
        await ctx.client.rpc(VoiceRpc).dictation({ action: "cancel" })
      } catch {}
    }

    ctx.add(Command, {
      id: "dictate",
      title: "Voice: start or stop dictation",
      description: "Click the microphone, speak, click again; the words land in the message box",
      keywords: "voice dictate microphone speech talk transcribe",
      section: "prompt",
      run: () => toggle(),
    })

    ctx.add(Command, {
      id: "dictate-cancel",
      title: "Voice: cancel the recording without transcribing",
      description: "Stops listening and throws the clip away",
      keywords: "voice dictate cancel microphone",
      section: "prompt",
      run: () => void cancel(),
    })

    // The app has no plugin hook for the composer's bottom bar, so the button
    // floats over it and follows the send arrow, like the router's controls.
    function MicButton() {
      const [spot, setSpot] = createSignal<{ right: number; top: number } | null>(null)

      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect()
        return r.width > 6 && r.height > 6 && r.bottom > 0 && r.top < window.innerHeight
      }

      const findAnchor = (): HTMLElement | null => {
        const buttons = Array.from(document.querySelectorAll("button"))
        const action = buttons
          .filter((b) => {
            const text = (b.getAttribute("aria-label") || "") + " " + (b.getAttribute("title") || "")
            return visible(b) && /send|submit|stop|cancel|interrupt/i.test(text)
          })
          .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
        if (action[0]) return action[0] as HTMLElement

        const areas = Array.from(document.querySelectorAll('textarea, [contenteditable="true"]')).filter(visible)
        areas.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)
        return (areas[0] as HTMLElement) ?? null
      }

      const place = () => {
        if (!ctx.sessions.current()) {
          setSpot(null)
          return
        }
        const el = findAnchor()
        if (!el) {
          setSpot(null)
          return
        }
        const r = el.getBoundingClientRect()
        if (el.tagName === "TEXTAREA" || el.getAttribute("contenteditable") === "true") {
          setSpot({ right: Math.round(window.innerWidth - r.right + 40), top: Math.round(r.bottom - 26) })
        } else {
          setSpot({ right: Math.round(window.innerWidth - r.left + 8), top: Math.round(r.top + r.height / 2 - 14) })
        }
      }

      onMount(() => {
        place()
        const timer = setInterval(place, 600)
        const onChange = () => place()
        window.addEventListener("resize", onChange)
        window.addEventListener("scroll", onChange, true)
        onCleanup(() => {
          clearInterval(timer)
          window.removeEventListener("resize", onChange)
          window.removeEventListener("scroll", onChange, true)
        })
      })

      onCleanup(() => {
        clearTimers()
        if (phase() === "recording") void cancel()
      })

      const label = () => {
        const current = phase()
        if (current === "recording") return "Stop and put the words in the message box"
        if (current === "starting") return "Starting the microphone…"
        if (current === "stopping") return "Transcribing…"
        return "Dictate: click, speak, click again"
      }

      const look = () => {
        const current = phase()
        if (current === "recording") {
          return { background: "#ef4444", border: "1px solid #ef4444", color: "#ffffff" }
        }
        if (current === "idle") {
          return { background: "rgba(148,163,184,0.14)", border: "1px solid rgba(148,163,184,0.45)", color: "inherit" }
        }
        return { background: "rgba(148,163,184,0.10)", border: "1px solid rgba(148,163,184,0.30)", color: "rgba(148,163,184,0.8)" }
      }

      return (
        <Show when={spot()}>
          <div
            style={{
              position: "fixed",
              "z-index": 70,
              right: spot()!.right + "px",
              top: spot()!.top + "px",
              "pointer-events": "auto",
              display: "inline-flex",
              "align-items": "center",
              gap: "6px",
              "user-select": "none",
            }}
          >
            <Show when={phase() === "recording" || phase() === "stopping"}>
              <span
                style={{
                  display: "inline-flex",
                  "align-items": "center",
                  padding: "3px 7px",
                  "border-radius": "999px",
                  "font-size": "11px",
                  "line-height": "1",
                  "font-variant-numeric": "tabular-nums",
                  "white-space": "nowrap",
                  background: phase() === "recording" ? "rgba(239,68,68,0.14)" : "rgba(148,163,184,0.12)",
                  color: phase() === "recording" ? "#ef4444" : "rgba(148,163,184,0.95)",
                  border: phase() === "recording" ? "1px solid rgba(239,68,68,0.35)" : "1px solid rgba(148,163,184,0.3)",
                }}
              >
                {phase() === "recording" ? clockText() : "…"}
              </span>
            </Show>
            <button
              type="button"
              aria-label={label()}
              title={label()}
              disabled={phase() === "starting" || phase() === "stopping"}
              onClick={() => toggle()}
              style={{
                width: "28px",
                height: "28px",
                display: "inline-flex",
                "align-items": "center",
                "justify-content": "center",
                "border-radius": "999px",
                padding: "0",
                cursor: phase() === "starting" || phase() === "stopping" ? "default" : "pointer",
                "line-height": "0",
                ...look(),
              }}
            >
              {phase() === "recording" ? stop : mic}
            </button>
          </div>
        </Show>
      )
    }

    ctx.add(Slot, {
      at: "window.bottom",
      order: 90,
      render: () => <MicButton />,
    })
  },
})
