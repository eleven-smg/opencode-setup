import { Rpc } from "@opencode/plugin/rpc"

// Shared contract between the server plugin (implementation in index.ts) and the
// desktop dropdown in gui-src/src/gui.tsx.
const Snapshot = {
  type: "object",
  properties: {
    paused: { type: "boolean" },
    fallbackEnabled: { type: "boolean" },
    chatFallback: { type: "boolean" },
    chatHold: { type: "boolean" },
    chatFollowsGlobal: { type: "boolean" },
    avoid: { type: "array", items: { type: "string" } },
    order: { type: "array", items: { type: "string" } },
    effective: { type: "array", items: { type: "string" } },
    choices: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, ref: { type: "string" } },
        required: ["name", "ref"],
        additionalProperties: false,
      },
    },
  },
  required: [
    "paused",
    "fallbackEnabled",
    "chatFallback",
    "chatHold",
    "chatFollowsGlobal",
    "avoid",
    "order",
    "effective",
    "choices",
  ],
  additionalProperties: false,
} as const

export const RescueRpc = Rpc.define({
  id: "rescue",
  methods: {
    status: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: Snapshot,
    },
    set: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          action: { type: "string" },
          value: { type: "string" },
          directory: { type: "string" },
        },
        required: ["sessionID", "action"],
        additionalProperties: false,
      },
      output: Snapshot,
    },
  },
  events: {},
})
