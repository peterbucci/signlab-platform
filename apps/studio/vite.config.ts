import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    fs: {
      allow: [".", fileURLToPath(new URL("../../packages/contracts/features", import.meta.url))],
    },
  },
  test: { environment: "jsdom" },
});
