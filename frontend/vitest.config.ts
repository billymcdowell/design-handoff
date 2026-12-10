import path from "node:path"
import { defineConfig, mergeConfig } from "vitest/config"
import viteConfig from "./vite.config"

export default mergeConfig(
  viteConfig,
  defineConfig({
    // The integration test loads backend/tests/helpers.mjs.
    server: { fs: { allow: [path.resolve(__dirname, "..")] } },
    test: {
      include: ["src/**/*.test.ts"],
      environment: "node",
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  }),
)
