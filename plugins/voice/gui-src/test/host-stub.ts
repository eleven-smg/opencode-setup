// Minimal stand-ins for the modules the OpenCode window provides to a plugin.
// Only what gui.tsx touches.
export const Slot = "slot"
export const Command = "command"
export const Plugin = {
  define(definition: any) {
    return definition
  },
}
