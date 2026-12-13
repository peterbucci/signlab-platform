import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Only the verified local runner may provide the model URL and trust anchor via define.
if (Object.keys(process.env).some((key) => key.toUpperCase().startsWith("VITE_SIGNLAB_"))) {
  throw new Error("Unset VITE_SIGNLAB_* variables and use npm run demo for local recognition.");
}

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  envDir: false,
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
  },
});
