import { Plugin } from "@opencode/plugin"
import { VoiceRpc } from "./rpc"
import { dictate } from "./engine"

export default Plugin.define({
  id: "voice",
  async setup(ctx: any) {
    await ctx.rpc.register(VoiceRpc, {
      dictation: async (input: any) => dictate(String(input?.action ?? "start")),
    })
  },
})
