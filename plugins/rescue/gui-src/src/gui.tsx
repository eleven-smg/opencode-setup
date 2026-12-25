import { Plugin, Slot } from "@opencode/plugin/gui"
import { For, Show, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { RescueRpc } from "../../rpc"

type Choice = { name: string; ref: string }

type Snapshot = {
  paused: boolean
  fallbackEnabled: boolean
  chatFallback: boolean
  chatHold: boolean
  chatFollowsGlobal: boolean
  avoid: string[]
  order: string[]
  effective: string[]
  choices: Choice[]
}

const EMPTY: Snapshot = {
  paused: false,
  fallbackEnabled: true,
  chatFallback: true,
  chatHold: false,
  chatFollowsGlobal: true,
  avoid: [],
  order: [],
  effective: [],
  choices: [],
}

const LABELS: Record<string, string> = {
  qwen: "Qwen 4 35B",
  lightning: "Nemotron 3.5 Lightning 30B",
  laguna: "Laguna XS 2.1",
  nano: "Nemotron 3 Nano Omni 30B Reasoning",
  supervl: "Nemotron 3.5 Super VL 120B",
  inkling: "Inkling 2 Small",
  "inkling-mini": "Inkling 2 Mini",
  glm: "GLM 5.3 Flash",
  kimi: "Kimi K3.1 Pro",
  deepseek: "DeepSeek V4.1 Flash (OpenCode free)",
  "lightning-free": "Nemotron 3.5 Lightning (OpenCode free)",
  nemotron: "Nemotron 3 Ultra 550B",
  mimo: "MiMo v2.6 Flash",
  openrouter: "OpenRouter free",
  agentrouter: "AgentRouter DeepSeek V4.1 Flash",
}

const labelFor = (name: string) => LABELS[name] ?? name

const GREEN = "#22c55e"
const RED = "#ef4444"
const AMBER = "#f59e0b"

// One Rescue button in the session header (top right). Clicking it opens a
// panel of switches and pickers, so every Rescue rule can be changed without
// remembering slash commands.
export default Plugin.define({
  setup(ctx) {
    const [snaps, setSnaps] = createStore<Record<string, Snapshot | undefined>>({})
    const loading = new Set<string>()

    const rpc = () => ctx.client.rpc(RescueRpc)

    const toast = (title: string, description: string, variant?: "default" | "success" | "error") => {
      ctx.toast.show({ title, description, variant })
    }

    const load = (id: string) => {
      if (snaps[id] || loading.has(id)) return
      loading.add(id)
      void rpc()
        .status({ sessionID: id })
        .then((value: any) => {
          if (value) setSnaps(id, value as Snapshot)
        })
        .catch(() => {})
        .finally(() => loading.delete(id))
    }

    // The panel shown when the Rescue button is clicked.
    function Panel(props: { id: string; directory?: string; initial: Snapshot; close: () => void }) {
      const [snap, setSnap] = createSignal<Snapshot>(props.initial)
      const [busy, setBusy] = createSignal(false)

      const run = async (action: string, value?: string) => {
        if (busy()) return
        setBusy(true)
        try {
          const next: any = await rpc().set({
            sessionID: props.id,
            action,
            ...(value !== undefined ? { value } : {}),
            ...(props.directory ? { directory: props.directory } : {}),
          } as any)
          if (next) {
            setSnap(next as Snapshot)
            setSnaps(props.id, next as Snapshot)
          }
        } catch (error: any) {
          toast("Rescue action failed", String(error?.message ?? error ?? "Unknown error"), "error")
        } finally {
          setBusy(false)
        }
      }

      const preferred = () => {
        const first = snap().order[0]
        if (!first) return ""
        return snap().choices.find((choice) => choice.ref === first)?.name ?? ""
      }

      const modelOptions = () =>
        snap().choices.map((choice) => ({ value: choice.name, label: labelFor(choice.name) }))

      const preferredOptions = () => [{ value: "", label: "Normal order" }, ...modelOptions()]

      // The list the user edits. With no saved order it starts from the real
      // effective order (global list minus avoided models), so ranking always
      // starts from what the chat would actually try.
      const ranked = () => (snap().order.length ? snap().order : snap().effective)

      const labelByRef = () => {
        const map: Record<string, string> = {}
        for (const choice of snap().choices) map[choice.ref] = labelFor(choice.name)
        return map
      }

      const moveRank = (from: number, delta: number) => {
        const list = [...ranked()]
        const to = from + delta
        if (to < 0 || to >= list.length) return
        const [item] = list.splice(from, 1)
        list.splice(to, 0, item)
        void run("order", list.join(","))
      }

      return (
        <ctx.ui.Dialog
          title="Rescue"
          description="Automatic failure recovery for this chat. Flip a switch or pick a model and it applies right away."
          footer={
            <ctx.ui.Button variant="contrast" onClick={props.close}>
              Done
            </ctx.ui.Button>
          }
        >
          <div style={{ display: "flex", "flex-direction": "column", gap: "18px" }}>
            <ctx.ui.SettingsSection title="Everywhere">
              <ctx.ui.SettingsRow
                title="Rescue is active"
                description="Off pauses all automatic recovery in every chat."
              >
                <ctx.ui.Switch
                  label="Rescue is active"
                  hideLabel
                  checked={!snap().paused}
                  disabled={busy()}
                  onChange={(on: boolean) => void run(on ? "resume" : "pause")}
                />
              </ctx.ui.SettingsRow>
              <ctx.ui.SettingsRow
                title="Automatic model switching"
                description="On: a failing chat moves to the next healthy model on its list. Off: every chat keeps retrying its own model, and after 3 failed retries Rescue asks the rescue chat for help."
              >
                <ctx.ui.Switch
                  label="Automatic model switching"
                  hideLabel
                  checked={snap().fallbackEnabled}
                  disabled={busy()}
                  onChange={(on: boolean) => void run(on ? "fallback-on" : "fallback-off")}
                />
              </ctx.ui.SettingsRow>
              <ctx.ui.SettingsRow
                title="Clear cooldowns and failure count"
                description="Use after fixing the cause yourself, so all models are tried fresh."
              >
                <ctx.ui.Button size="small" disabled={busy()} onClick={() => void run("reset")}>
                  Reset
                </ctx.ui.Button>
              </ctx.ui.SettingsRow>
            </ctx.ui.SettingsSection>

            <ctx.ui.SettingsSection title="This chat">
              <ctx.ui.SettingsRow
                title="This chat can switch models"
                description="Turn off to keep this chat on its own model even when switching is on everywhere. It retries its own model, and after 3 failed retries Rescue asks the rescue chat for help."
              >
                <ctx.ui.Switch
                  label="This chat can switch models"
                  hideLabel
                  checked={snap().chatFallback}
                  disabled={busy()}
                  onChange={(on: boolean) => void run(on ? "chat-allow" : "chat-hold-on")}
                />
              </ctx.ui.SettingsRow>
              <Show when={!snap().chatFollowsGlobal}>
                <ctx.ui.SettingsRow
                  title="This chat has its own setting"
                  description="It no longer follows the everywhere switch above."
                >
                  <ctx.ui.Button size="small" disabled={busy()} onClick={() => void run("chat-follow")}>
                    Follow everywhere
                  </ctx.ui.Button>
                </ctx.ui.SettingsRow>
              </Show>
              <ctx.ui.SettingsRow
                title="Try one model first"
                description="Puts that model at the top of this chat's own order, keeping the rest of your ranking behind it."
              >
                <ctx.ui.Select
                  label="Try one model first"
                  options={preferredOptions()}
                  value={preferred()}
                  disabled={busy()}
                  onChange={(value: string) => void run(value ? "prefer" : "prefer-clear", value || undefined)}
                />
              </ctx.ui.SettingsRow>
              <ctx.ui.SettingsRow
                title="Rank this chat's models"
                description="Move a model up or down; the top one is tried first. Changes save right away."
              />
              <For each={ranked()}>
                {(ref, index) => (
                  <div
                    style={{
                      display: "flex",
                      "align-items": "center",
                      gap: "10px",
                      padding: "2px 0 2px 2px",
                    }}
                  >
                    <span style={{ width: "18px", opacity: 0.6, "font-size": "11px", "text-align": "right" }}>
                      {index() + 1}
                    </span>
                    <div style={{ display: "flex", "flex-direction": "column", "min-width": "0" }}>
                      <span style={{ "font-size": "13px" }}>{labelByRef()[ref] ?? ref}</span>
                      <span style={{ "font-size": "11px", opacity: 0.55 }}>{ref}</span>
                    </div>
                    <div style={{ display: "flex", gap: "4px", "margin-left": "auto" }}>
                      <ctx.ui.Button
                        size="small"
                        disabled={busy() || index() === 0}
                        onClick={() => moveRank(index(), -1)}
                      >
                        ↑
                      </ctx.ui.Button>
                      <ctx.ui.Button
                        size="small"
                        disabled={busy() || index() === ranked().length - 1}
                        onClick={() => moveRank(index(), 1)}
                      >
                        ↓
                      </ctx.ui.Button>
                    </div>
                  </div>
                )}
              </For>
              <Show when={snap().order.length > 0}>
                <ctx.ui.SettingsRow
                  title="Use the normal order again"
                  description="Removes this chat's custom ranking."
                >
                  <ctx.ui.Button size="small" disabled={busy()} onClick={() => void run("order", "")}>
                    Reset order
                  </ctx.ui.Button>
                </ctx.ui.SettingsRow>
              </Show>
              <ctx.ui.SettingsRow
                title="Retry this chat now"
                description="Clears this chat's cooldowns and continues on its current model."
              >
                <ctx.ui.Button size="small" disabled={busy()} onClick={() => void run("retry")}>
                  Retry now
                </ctx.ui.Button>
              </ctx.ui.SettingsRow>
              <ctx.ui.SettingsRow
                title="Switch this chat to"
                description="Picks a model, switches this chat to it now, and continues the work."
              >
                <ctx.ui.Select
                  label="Switch this chat to"
                  options={modelOptions()}
                  value={undefined}
                  placeholder="Pick a model…"
                  disabled={busy()}
                  onChange={(value: string) => void run("use", value)}
                />
              </ctx.ui.SettingsRow>
            </ctx.ui.SettingsSection>

            <ctx.ui.SettingsSection title="Never switch this chat to">
              <For each={snap().choices}>
                {(choice) => (
                  <ctx.ui.SettingsRow title={labelFor(choice.name)} description={choice.ref}>
                    <ctx.ui.Switch
                      label={"Never switch this chat to " + labelFor(choice.name)}
                      hideLabel
                      checked={snap().avoid.includes(choice.ref)}
                      disabled={busy()}
                      onChange={(on: boolean) => void run(on ? "avoid-add" : "avoid-remove", choice.name)}
                    />
                  </ctx.ui.SettingsRow>
                )}
              </For>
            </ctx.ui.SettingsSection>
          </div>
        </ctx.ui.Dialog>
      )
    }

    ctx.add(Slot, {
      at: "session.header",
      order: 11,
      render: (input: any) => {
        const id = input.session.id
        load(id)

        const current = () => snaps[id] ?? EMPTY
        const color = () => (current().paused ? RED : current().chatFallback ? GREEN : AMBER)
        const badge = () => (current().paused ? "PAUSED" : current().chatFallback ? "ON" : "OWN MODEL")

        const open = async () => {
          let initial = current()
          try {
            const fresh: any = await rpc().status({ sessionID: id })
            if (fresh) {
              initial = fresh as Snapshot
              setSnaps(id, fresh as Snapshot)
            }
          } catch {}
          ctx.dialogs.open((dialog: any) => (
            <Panel id={id} directory={input.session.directory} initial={initial} close={() => dialog.close()} />
          ))
        }

        return (
          <button
            type="button"
            title="Rescue settings: click to open the switches for this chat"
            onClick={() => void open()}
            style={{
              display: "inline-flex",
              "align-items": "center",
              gap: "6px",
              padding: "4px 10px 4px 8px",
              "border-radius": "999px",
              border: "1px solid " + color() + "59",
              background: color() + "1f",
              cursor: "pointer",
              "font-size": "11px",
              "line-height": "1",
              color: color(),
              "user-select": "none",
              "white-space": "nowrap",
            }}
          >
            <span
              style={{
                width: "8px",
                height: "8px",
                "border-radius": "50%",
                background: color(),
                display: "inline-block",
              }}
            />
            <span style={{ "font-weight": "600", "letter-spacing": "0.02em" }}>
              Rescue: {badge()}
            </span>
          </button>
        )
      },
    })
  },
})
