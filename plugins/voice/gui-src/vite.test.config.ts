import { defineConfig } from "vite"
import solid from "vite-plugin-solid"
import { fileURLToPath } from "node:url"

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Dev only: builds test/harness.ts as one classic script so test-dist/index.html
// can be opened straight from disk, with the app's own modules replaced by stubs.
export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@opencode/plugin/gui": here("./test/host-stub.ts"),
      "@opencode/plugin/rpc": here("./test/rpc-stub.ts"),
    },
  },
  build: {
    outDir: "test-dist",
    emptyOutDir: true,
    minify: false,
    target: "es2020",
    lib: {
      entry: here("./test/harness.ts"),
      formats: ["iife"],
      name: "Harness",
      fileName: () => "harness.js",
    },
  },
})
