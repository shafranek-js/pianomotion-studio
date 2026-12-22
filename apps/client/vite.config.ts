import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { testingHandDiagnosticsPlugin } from "./testingHandDiagnosticsPlugin.ts";
import { riffscoreIntegrationPlugin } from "./riffscoreIntegrationPlugin.ts";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: process.env.VITE_BASE || "/",
  define: {
    __APP_BASE_PATH__: JSON.stringify(process.env.VITE_APP_BASE_PATH || "/"),
    __PIANOMOTION_BUILD_ID__: JSON.stringify(process.env.VITE_RELEASE_BUILD_ID || "development"),
  },
  resolve: {
    alias: {
      "@handthesia/engine-ts": fileURLToPath(new URL("../../packages/engine-ts/src/index.ts", import.meta.url)),
      tone: fileURLToPath(new URL("./src/scoreEditor/riffscoreToneBridge.ts", import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ["riffscore"],
  },
  worker: {
    format: "es",
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-osmd", test: /[\\/]node_modules[\\/]opensheetmusicdisplay[\\/]/, priority: 30 },
            { name: "vendor-riffscore", test: /[\\/]node_modules[\\/](riffscore|tonal|@tonaljs)[\\/]/, priority: 28 },
            { name: "vendor-three", test: /[\\/]node_modules[\\/]three[\\/]/, priority: 25 },
            { name: "vendor-pixi", test: /[\\/]node_modules[\\/](pixi\.js|@pixi)[\\/]/, priority: 20 },
            { name: "vendor-mediabunny", test: /[\\/]node_modules[\\/]mediabunny[\\/]/, priority: 20 },
            { name: "vendor-zod", test: /[\\/]node_modules[\\/]zod[\\/]/, priority: 18 },
            { name: "vendor-lucide", test: /[\\/]node_modules[\\/]lucide-react[\\/]/, priority: 18 },
            { name: "vendor-radix", test: /[\\/]node_modules[\\/]@radix-ui[\\/]/, priority: 18 },
            { name: "vendor-fflate", test: /[\\/]node_modules[\\/]fflate[\\/]/, priority: 18 },
            { name: "vendor-react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 15 },
          ],
        },
      },
    },
  },
  plugins: [react(), testingHandDiagnosticsPlugin(), riffscoreIntegrationPlugin()],
});
