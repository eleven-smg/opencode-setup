import { Rpc } from "@opencode/plugin/rpc"

// Contract shared by the server part (implementation) and the desktop GUI part
// (the Router pill next to the composer).
export const RouterRpc = Rpc.define({
  id: "router",
  methods: {
    status: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          on: { type: "boolean" },
          speed: { type: "boolean" },
        },
        required: ["on", "speed"],
        additionalProperties: false,
      },
    },
    set: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          action: { type: "string", enum: ["on", "off", "toggle", "fast", "quality"] },
        },
        required: ["sessionID", "action"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          on: { type: "boolean" },
          speed: { type: "boolean" },
        },
        required: ["on", "speed"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
