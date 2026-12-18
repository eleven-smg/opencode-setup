import { Plugin, Slot } from "@opencode/plugin/gui"
import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { RouterRpc } from "../../rpc"
import routerOnIcon from "./icons/router-on.svg?raw"
import routerOffIcon from "./icons/router-off.svg?raw"

type State = { on: boolean; speed: boolean }
type QueueMode = "now" | "queue" | "away"

// Appended to a queued message when the user picks "Queue + I'm away".
const AWAY_NOTE = [
  "While I'm away: I'm stepping away now and can't answer questions, pick options, or approve changes in scope.",
  "",
  "Please don't wait on me. Keep going on everything you can finish safely on your own, make the reasonable choice where one is clearly better, and write down anything that truly needs my input instead of stopping to ask. If a choice is risky or hard to undo, leave it alone and note it.",
  "",
  'When I come back and say "I\'m back", reply with one short list of the decisions and questions you need from me. For each one, give the option you recommend and a one-line reason, then wait for my answers.',
  "",
  "If you finish everything before I return, post a short status: what's done, what's left, and what's waiting on me.",
].join("\n")

// The "I'm back" reminder lives in the browser's own store, so a page or
// plugin reload does not forget an away queue the agent is still working on.
const AWAY_KEY = "opencode-router:away:"
const AWAY_TTL = 12 * 60 * 60 * 1000

type Away = { at: number; seen: boolean }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const readAway = (id: string): Away | null => {
  try {
    const raw = localStorage.getItem(AWAY_KEY + id)
    if (!raw) return null
    const value = JSON.parse(raw) as Away
    if (!value || typeof value.at !== "number") return null
    if (Date.now() - value.at > AWAY_TTL) return null
    return { at: value.at, seen: !!value.seen }
  } catch {
    return null
  }
}

const writeAway = (id: string, value: Away | null) => {
  try {
    if (value) localStorage.setItem(AWAY_KEY + id, JSON.stringify(value))
    else localStorage.removeItem(AWAY_KEY + id)
  } catch {}
}

// Two controls, same state:
// - a small red/green switch in the session header (top right)
// - a queue button, the away reminder and a router switch just left of the send arrow
export default Plugin.define({
  icons: { "router-on": routerOnIcon, "router-off": routerOffIcon },
  setup(ctx) {
    const [state, setState] = createStore<Record<string, State | undefined>>({})
    const loading = new Set<string>()

    const rpc = () => ctx.client.rpc(RouterRpc)

    const load = (id: string) => {
      if (state[id] || loading.has(id)) return
      loading.add(id)
      void rpc()
        .status({ sessionID: id })
        .then((value: any) => setState(id, { on: !!value?.on, speed: !!value?.speed }))
        .catch(() => {})
        .finally(() => loading.delete(id))
    }

    const toggle = async (id: string) => {
      try {
        const current: any = state[id] ?? (await rpc().status({ sessionID: id }))
        setState(id, { on: !!current?.on, speed: !!current?.speed })
        const next: any = await rpc().set({ sessionID: id, action: "toggle" })
        setState(id, { on: !!next?.on, speed: !!next?.speed })
      } catch {}
    }

    // --- Queue ---------------------------------------------------------
    const [queued, setQueued] = createSignal(0)
    const [working, setWorking] = createSignal(false)
    const [away, setAway] = createSignal<Away | null>(null)

    // Scope server calls to the session's own folder, so a worktree chat
    // reads and writes its own location.
    const at = (session: any) => ({ headers: { "x-opencode-directory": session.directory } })

    const toast = (title: string, description: string, variant?: "default" | "success" | "error") => {
      ctx.toast.show({ title, description, variant })
    }

    const countQueued = (items: any) => {
      const list = Array.isArray(items) ? items : (items?.data ?? [])
      return list.filter((item: any) => item?.type === "user" && item?.delivery === "queue").length
    }

    // One poll drives the queue count, the working dot and the away reminder.
    const poll = async (session: any) => {
      try {
        const active: any = await ctx.client.session.active(at(session)).catch(() => ({}))
        const busy = !!active?.[session.id]
        setWorking(busy)

        const items: any = await ctx.client.session.inbox.list({ sessionID: session.id }, at(session)).catch(() => ([]))
        const count = countQueued(items)
        setQueued(count)

        // The reminder only counts as ready once the away queue has actually
        // started or waited, so a slow server never shows it too early.
        const current = away()
        if (current && !current.seen && (busy || count > 0)) {
          const next = { ...current, seen: true }
          writeAway(session.id, next)
          if (ctx.sessions.current()?.id === session.id) setAway(next)
        }
      } catch {}
    }

    const markAway = (session: any) => {
      const value = { at: Date.now(), seen: false }
      writeAway(session.id, value)
      if (ctx.sessions.current()?.id === session.id) setAway(value)
    }

    const dismissAway = () => {
      const session = ctx.sessions.current()
      if (!session) return
      writeAway(session.id, null)
      setAway(null)
    }

    // True when the away session is idle again with nothing left in its queue.
    const reminderReady = () => {
      const current = away()
      return !!current && current.seen && !working() && queued() === 0
    }

    const sendBack = async () => {
      const session = ctx.sessions.current()
      if (!session) return
      try {
        const active: any = await ctx.client.session.active(at(session)).catch(() => ({}))
        const busy = !!active?.[session.id]
        await ctx.client.session.prompt(
          {
            sessionID: session.id,
            text: "I'm back",
            ...(busy ? { delivery: "queue" as const } : {}),
          },
          at(session),
        )
        writeAway(session.id, null)
        setAway(null)
        toast(
          "Sent: I'm back",
          busy ? "It runs as soon as the current turn finishes." : "The chat was free, so it started now.",
          "success",
        )
      } catch (error: any) {
        toast("Couldn't send", String(error?.message ?? error ?? "Unknown error"), "error")
      }
    }

    // The app's own send path, so the queue carries the whole draft: the text,
    // `@` mentions, dropped-in files and images. It has no plugin hook, so the
    // buttons are clicked for it.
    const shown = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect()
      return r.width > 6 && r.height > 6 && r.bottom > 0 && r.top < window.innerHeight
    }

    const clickAction = (action: string) => {
      const found = Array.from(document.querySelectorAll('[data-action="' + action + '"]')).filter(shown)
      const el = found[found.length - 1] as HTMLButtonElement | undefined
      if (!el || el.disabled) return false
      el.click()
      return true
    }

    // `composer-submit` sends with the user's follow-up setting (steer by
    // default); `composer-alternate-delivery` sends with the opposite one.
    const submitNatively = async (session: any, mode: QueueMode) => {
      const active: any = await ctx.client.session.active(at(session)).catch(() => ({}))
      const busy = !!active?.[session.id]
      // A free chat has nothing to wait for, so all three choices start now.
      if (!busy) return { sent: clickAction("composer-submit"), busy }

      const current = ctx.screen.current()?.composer.delivery()
      if (current !== "steer" && current !== "queue") return { sent: false, busy }

      const wanted = mode === "now" ? "steer" : "queue"
      return { sent: clickAction(current === wanted ? "composer-submit" : "composer-alternate-delivery"), busy }
    }

    const waitUntil = async (test: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (test()) return true
        await sleep(120)
      }
      return test()
    }

    // Send the composer's draft without interrupting a running answer.
    const send = async (mode: QueueMode) => {
      const screen = ctx.screen.current()
      const session = ctx.sessions.current()
      if (!screen || !session) {
        toast("Open a chat first", "The queue button works inside a chat.", "error")
        return
      }

      const composer = screen.composer
      const original = composer.text()
      const typed = original.trim()

      // An empty box can still hold a file or an image, which the app's own
      // send takes; only a truly empty draft is refused, further down.
      const noteID = "router-away-" + Date.now()
      let noteAttached = false
      let noteTyped = false

      try {
        // The away note rides along as an attachment when there is text, so
        // mentions and files stay untouched; with an empty box it is typed in.
        if (mode === "away") {
          if (typed) {
            composer.attach({
              type: "note",
              origin: "opencode-model-router",
              commentID: noteID,
              label: "I'm away",
              title: "Working while I'm away",
              subtitle: "Added by the Queue button",
              icon: "clock",
              subject: "this work session",
              comment: AWAY_NOTE,
            })
            noteAttached = true
          } else {
            composer.setText(AWAY_NOTE)
            noteTyped = true
          }
          await sleep(100)
        }

        const viaApp = await submitNatively(session, mode)

        if (viaApp.sent) {
          // The app clears the draft as soon as it takes it. If the box still
          // holds the text, the send did not happen: put everything back.
          const took = await waitUntil(() => composer.text().trim() === "", 2500)
          if (!took) {
            if (noteAttached) composer.detach(noteID)
            if (noteTyped) composer.setText("")
            toast("Couldn't queue", "The draft is still in the box. Try again, or press send yourself.", "error")
            return
          }

          if (mode === "away") markAway(session)
          const busy = viaApp.busy
          if (mode === "now") {
            toast(
              busy ? "Sent into the running turn" : "Sent",
              busy ? "It reaches the model at its next step." : "The chat was free, so it started now.",
              "success",
            )
          } else if (busy) {
            toast(
              mode === "away" ? "Queued with the away note" : "Queued",
              "It runs when this chat finishes. The whole draft went with it.",
              "success",
            )
          } else {
            toast(
              mode === "away" ? "Sent with the away note" : "Sent",
              "The chat was free, so it started now.",
              "success",
            )
          }
          void poll(session)
          return
        }

        // Fallback when the app's send button cannot be reached: text only.
        if (noteAttached) composer.detach(noteID)
        const active: any = await ctx.client.session.active(at(session)).catch(() => ({}))
        const busy = !!active?.[session.id]
        const text = mode === "away" ? (typed ? typed + "\n\n---\n\n" + AWAY_NOTE : AWAY_NOTE) : typed
        if (!text) {
          if (noteTyped) composer.setText("")
          toast("Nothing to queue", "Type your message in the box first.", "error")
          return
        }

        await ctx.client.session.prompt(
          {
            sessionID: session.id,
            text,
            ...(busy ? { delivery: mode === "now" ? ("steer" as const) : ("queue" as const) } : {}),
          },
          at(session),
        )
        composer.setText("")
        if (mode === "away") markAway(session)

        toast(
          mode === "away" ? "Queued with the away note" : busy ? (mode === "now" ? "Sent into the running turn" : "Queued") : "Sent",
          "Text only: anything attached stayed in the box. " +
            (busy && mode !== "now"
              ? "It runs when this chat finishes."
              : busy
                ? "It reaches the model at its next step."
                : "The chat was free, so it started now."),
          "success",
        )
        void poll(session)
      } catch (error: any) {
        if (noteAttached) composer.detach(noteID)
        // Put the box back only when it is empty or still holds the note we
        // typed, so typing done meanwhile is never wiped.
        const left = composer.text().trim()
        if (!left || (noteTyped && left === AWAY_NOTE.trim())) composer.setText(original)
        toast("Couldn't send", String(error?.message ?? error ?? "Unknown error"), "error")
      }
    }

    const queueLabel = () => (queued() > 0 ? "Queue (" + queued() + ")" : "Queue")

    ctx.add(Slot, {
      at: "session.header",
      order: 10,
      render: (input: any) => {
        // Read the store inside every expression below. The slot renders once,
        // so a value captured here would freeze the switch on its first state.
        const isOn = () => !!state[input.session.id]?.on
        load(input.session.id)
        return (
          <button
            type="button"
            title={"Model router: click to turn it " + (isOn() ? "off" : "on") + " in this chat"}
            onClick={() => void toggle(input.session.id)}
            style={{
              display: "inline-flex",
              "align-items": "center",
              gap: "7px",
              padding: "3px 9px 3px 4px",
              "border-radius": "999px",
              border: "1px solid " + (isOn() ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.35)"),
              background: isOn() ? "rgba(34,197,94,0.12)" : "rgba(239,68,68,0.12)",
              cursor: "pointer",
              "font-size": "11px",
              "line-height": "1",
              color: isOn() ? "#22c55e" : "#ef4444",
              "user-select": "none",
            }}
          >
            <span
              style={{
                position: "relative",
                display: "inline-block",
                width: "26px",
                height: "14px",
                "border-radius": "999px",
                background: isOn() ? "#22c55e" : "#ef4444",
                transition: "background 120ms ease",
              }}
            >
              <span
                style={{
                  position: "absolute",
                  top: "1px",
                  left: isOn() ? "13px" : "1px",
                  width: "12px",
                  height: "12px",
                  "border-radius": "50%",
                  background: "#ffffff",
                  transition: "left 120ms ease",
                }}
              />
            </span>
            <span style={{ "font-weight": "600", "letter-spacing": "0.02em" }}>{isOn() ? "ON" : "OFF"}</span>
          </button>
        )
      },
    })

    // The queue button, the away reminder and the router switch, pinned just
    // left of the send arrow inside the composer's bottom bar. The app has no
    // plugin hook for that bar, so these float over it and follow the send
    // button.
    function ComposerTools() {
      const [spot, setSpot] = createSignal<{ right: number; top: number } | null>(null)
      // Our own floating row, so the mic search below never mistakes the Queue
      // button for the app's mic and walks the row off the screen.
      let box: HTMLElement | null = null

      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect()
        return r.width > 6 && r.height > 6 && r.bottom > 0 && r.top < window.innerHeight
      }

      // The app's own control immediately left of send (the mic), plus the
      // elapsed clock that replaces it while recording. Park the row left of
      // whichever reaches furthest left, so the order stays
      // router > Queue > mic/timer > send.
      const leftOfSend = (send: HTMLElement): number => {
        const r = send.getBoundingClientRect()
        const middle = r.top + r.height / 2
        const inBand = (x: DOMRect) =>
          x.width > 6 &&
          x.height > 6 &&
          Math.abs(x.top + x.height / 2 - middle) < 22 &&
          x.right <= r.left + 4 &&
          x.right > r.left - 240

        let boundary = r.left

        const buttons = Array.from(document.querySelectorAll("button"))
          .filter((b) => !(box && box.contains(b)))
          .map((b) => (b as HTMLElement).getBoundingClientRect())
          .filter(inBand)
          .sort((a, b) => b.right - a.right)
        if (buttons[0]) boundary = Math.min(boundary, buttons[0].left)

        // The recording clock is a text chip, not a button. Match any short,
        // time-like label in the band so "0:07" and "0:07 / 2:00" both count.
        const clocks = Array.from(document.querySelectorAll("div, span"))
          .filter((el) => !(box && box.contains(el)))
          .filter((el) => {
            const text = (el.textContent || "").trim()
            return text.length > 0 && text.length <= 24 && /\d{1,2}:\d{2}/.test(text)
          })
          .map((el) => (el as HTMLElement).getBoundingClientRect())
          .filter((x) => x.width < 150 && inBand(x))
          .sort((a, b) => b.right - a.right)
        if (clocks[0]) boundary = Math.min(boundary, clocks[0].left)

        return boundary
      }

      const findAnchor = (): HTMLElement | null => {
        // The send arrow becomes a stop button while the chat is working, so
        // match both. The rightmost match is the one in the composer's corner.
        const buttons = Array.from(document.querySelectorAll("button"))
        const action = buttons
          .filter((b) => {
            const text = (b.getAttribute("aria-label") || "") + " " + (b.getAttribute("title") || "")
            return visible(b) && /send|submit|stop|cancel|interrupt/i.test(text)
          })
          .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
        if (action[0]) return action[0] as HTMLElement

        // Fall back to the prompt editor itself: textarea, or the rich editor
        // the desktop app uses.
        const areas = Array.from(
          document.querySelectorAll('textarea, [contenteditable="true"]'),
        ).filter(visible)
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
          setSpot({
            right: Math.round(window.innerWidth - leftOfSend(el) + 8),
            top: Math.round(r.top + r.height / 2 - 15),
          })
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

      createEffect(() => {
        const session = ctx.sessions.current()
        if (session) {
          load(session.id)
          setAway(readAway(session.id))
          void poll(session)
        }
      })

      onMount(() => {
        const timer = setInterval(() => {
          const session = ctx.sessions.current()
          if (session) void poll(session)
        }, 3000)
        onCleanup(() => clearInterval(timer))
      })

      const isOn = () => {
        const session = ctx.sessions.current()
        return session ? !!state[session.id]?.on : false
      }

      return (
        <Show when={spot()}>
          <div
            ref={(el: any) => {
              box = el
            }}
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
            <button
              type="button"
              title={"Model router: click to turn it " + (isOn() ? "off" : "on") + " in this chat"}
              onClick={() => {
                const session = ctx.sessions.current()
                if (session) void toggle(session.id)
              }}
              style={{
                position: "relative",
                display: "inline-flex",
                "align-items": "center",
                padding: "1px 3px",
                "border-radius": "999px",
                border: "1px solid " + (isOn() ? "rgba(34,197,94,0.45)" : "rgba(239,68,68,0.45)"),
                background: isOn() ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.14)",
                cursor: "pointer",
              }}
            >
              <span
                style={{
                  position: "relative",
                  display: "inline-block",
                  width: "28px",
                  height: "16px",
                  "border-radius": "999px",
                  background: isOn() ? "#22c55e" : "#ef4444",
                  transition: "background 120ms ease",
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    top: "1px",
                    left: isOn() ? "13px" : "1px",
                    width: "14px",
                    height: "14px",
                    "border-radius": "50%",
                    background: "#ffffff",
                    transition: "left 120ms ease",
                  }}
                />
              </span>
            </button>
            <Show when={away()}>
              <Show
                when={reminderReady()}
                fallback={
                  <span
                    title="You're away. The I'm back button appears when this chat finishes its queue."
                    style={{
                      display: "inline-flex",
                      "align-items": "center",
                      gap: "5px",
                      padding: "3px 8px",
                      "border-radius": "999px",
                      border: "1px dashed rgba(148,163,184,0.5)",
                      background: "rgba(148,163,184,0.10)",
                      color: "rgba(148,163,184,0.95)",
                      "font-size": "11px",
                      "line-height": "1",
                      "white-space": "nowrap",
                    }}
                  >
                    <span
                      style={{
                        width: "6px",
                        height: "6px",
                        "border-radius": "50%",
                        background: "currentColor",
                        opacity: working() ? 0.9 : 0.5,
                      }}
                    />
                    {queued() > 0 ? "Away · " + queued() : "Away"}
                  </span>
                }
              >
                <span
                  style={{
                    display: "inline-flex",
                    "align-items": "center",
                    gap: "2px",
                    padding: "2px 2px 2px 9px",
                    "border-radius": "999px",
                    border: "1px solid rgba(34,197,94,0.55)",
                    background: "rgba(34,197,94,0.16)",
                  }}
                >
                  <button
                    type="button"
                    title="Tell the agent you're back and ask for the decisions it needs"
                    onClick={() => void sendBack()}
                    style={{
                      display: "inline-flex",
                      "align-items": "center",
                      gap: "5px",
                      padding: "2px 4px",
                      border: "none",
                      background: "transparent",
                      color: "#22c55e",
                      "font-size": "11px",
                      "font-weight": "600",
                      "line-height": "1",
                      cursor: "pointer",
                      "white-space": "nowrap",
                    }}
                  >
                    I'm back
                  </button>
                  <button
                    type="button"
                    title="Remove the I'm back reminder"
                    onClick={dismissAway}
                    style={{
                      width: "16px",
                      height: "16px",
                      display: "inline-flex",
                      "align-items": "center",
                      "justify-content": "center",
                      padding: "0",
                      border: "none",
                      "border-radius": "50%",
                      background: "transparent",
                      color: "rgba(34,197,94,0.75)",
                      "font-size": "12px",
                      "line-height": "1",
                      cursor: "pointer",
                    }}
                  >
                    ×
                  </button>
                </span>
              </Show>
            </Show>
            <ctx.ui.Menu
              label={queueLabel()}
              trigger="button"
              icon="clock"
              placement="top-end"
              items={[
                {
                  type: "group",
                  label: "Run after this chat is free",
                  items: [
                    {
                      label: "Queue message",
                      icon: "clock",
                      onSelect: () => void send("queue"),
                    },
                    {
                      label: "Queue + I'm away",
                      icon: "prompt",
                      onSelect: () => void send("away"),
                    },
                  ],
                },
                { type: "separator" },
                {
                  label: "Send now",
                  icon: "arrow-up",
                  onSelect: () => void send("now"),
                },
              ]}
            />
          </div>
        </Show>
      )
    }

    ctx.add(Slot, {
      at: "window.bottom",
      render: () => <ComposerTools />,
    })
  },
})
