import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { attachDevApi } from "./lib/dev-api.js";
import { loadLocalEnv } from "./lib/env.js";

export default defineConfig(() => {
  loadLocalEnv();

  return {
    plugins: [
      react(),
      {
        name: "shop-notes-api",
        configureServer(server) {
          attachDevApi(server.middlewares);
        },
        configurePreviewServer(server) {
          attachDevApi(server.middlewares);
        },
      },
    ],
    server: {
      host: true,
      port: 5173,
    },
  };
});
