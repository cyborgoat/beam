import path from "node:path";
import { defineConfig, normalizePath } from "vite";
import react from "@vitejs/plugin-react";

const extensionsRoot = normalizePath(path.resolve(__dirname, "extensions")) + "/";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "beam-host-boundary",
      moduleParsed({ id }) {
        if (id.startsWith(extensionsRoot)) {
          this.error(`Beam imports extension source ${id}. Load extensions through their manifests and bundles.`);
        }
      },
    },
  ],
  resolve: {
    alias: {
      "@beam/plugin-sdk": path.resolve(__dirname, "packages/plugin-sdk/src/index.ts"),
    },
  },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
