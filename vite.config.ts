import { randomUUID } from "node:crypto";
import path from "node:path";
import { defineConfig, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import { pluginSources } from "./scripts/plugin-sources.mjs";

const pluginsRoot = process.env.BEAM_PLUGINS_DIR && normalizePath(pluginSources(__dirname)) + "/";

export default defineConfig({
  worker: { format: "es" },
  // Beam's CSP permits local font files. Keep even the smallest KaTeX fonts out of data URLs.
  build: { assetsInlineLimit: file => /\.(?:woff2?|ttf)$/i.test(file) ? false : undefined },
  plugins: [
    react(),
    {
      name: "beam-local-plugin-install",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use("/__beam/install", (req, res) => {
          const origin = req.headers.origin;
          if (req.method !== "POST" || !origin || !/^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(origin)) {
            res.writeHead(403).end();
            return;
          }
          res.setHeader("Access-Control-Allow-Origin", origin);
          const id = new URL(req.url ?? "/", origin).searchParams.get("id");
          if (!id || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)) {
            res.writeHead(400).end();
            return;
          }
          const token = randomUUID();
          const ack = (reply: string) => {
            if (reply === token) res.writeHead(202).end();
          };
          const timeout = setTimeout(() => res.writeHead(503).end(), 3000);
          res.on("close", () => {
            clearTimeout(timeout);
            server.ws.off("beam:received", ack);
          });
          server.ws.on("beam:received", ack);
          server.ws.send("beam:install", { id, token });
        });
      },
    },
    {
      name: "beam-host-boundary",
      moduleParsed({ id }) {
        if (pluginsRoot && id.startsWith(pluginsRoot)) {
          this.error(`Beam imports plugin source ${id}. Load plugins through their manifests and bundles.`);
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
    port: 2326,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
