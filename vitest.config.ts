import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: {
      "@handthesia/engine-ts": fileURLToPath(new URL("./packages/engine-ts/src/index.ts", import.meta.url)),
      tone: fileURLToPath(new URL("./apps/client/src/scoreEditor/riffscoreToneBridge.ts", import.meta.url)),
    },
  },
  test: {
    include: [
      "apps/**/*.{test,spec}.{ts,tsx}",
      "packages/**/*.{test,spec}.{ts,tsx}",
      "tests/unit/**/*.{test,spec}.{ts,tsx}",
    ],
    environment: "node",
    passWithNoTests: false,
  },
});
