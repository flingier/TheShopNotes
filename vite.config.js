import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { attachDevApi } from "./lib/dev-api.js";
import { loadLocalEnv } from "./lib/env.js";

export default defineConfig(() => {
  loadLocalEnv();
  // Until a Blob store is configured, local password changes persist in a gitignored file.
  if (
    !process.env.VERCEL &&
    !(process.env.BLOB_STORE_ID || "").trim() &&
    !(process.env.BLOB_READ_WRITE_TOKEN || "").trim() &&
    !(process.env.PASSWORD_STORE_FILE || "").trim()
  ) {
    process.env.PASSWORD_STORE_FILE = resolve(process.cwd(), ".data/admin-password.json");
  }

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
