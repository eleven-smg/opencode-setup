import { Rpc } from "@opencode/plugin/rpc"

// Shared by the server part (index.ts, which owns the Hex subprocess) and the
// desktop GUI part (gui-src/src/gui.tsx, the microphone button beside the send
// arrow).
const reply = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    text: { type: "string" },
    ms: { type: "number" },
    error: { type: "string" },
  },
  required: ["ok", "text", "ms", "error"],
  additionalProperties: false,
} as const

export const VoiceRpc = Rpc.define({
  id: "voice",
  methods: {
    // Drives Hex's own recorder by command line. No audio crosses this call:
    // Hex captures it, transcribes it on this machine, and returns only text.
    dictation: {
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["start", "stop", "cancel"] },
        },
        required: ["action"],
        additionalProperties: false,
      },
      output: reply,
    },
  },
  events: {},
})
