import { validators } from "./validators";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "studio-static-schema",
      resolveId(id) {
        if (id === "virtual:studio-validators") return "\0" + id;
      },
      load(id) {
        if (id === "\0virtual:studio-validators") return validators();
      },
    },
    {
      name: "studio-build-boundary",
      apply: "build",
      generateBundle(_, bundle) {
        for (const file of Object.values(bundle)) {
          if (file.type === "asset") {
            if (/\.(?:onnx|task|wasm|tflite|keras|pt)$/i.test(file.fileName)) {
              this.error("Unexpected model or runtime asset in Studio");
            }
            continue;
          }
          for (const id of Object.keys(file.modules)) {
            if (
              /\/(?:apps\/demo|services|node_modules\/(?:@mediapipe|@tensorflow|onnxruntime-web|keras))\//.test(
                id.replaceAll("\\", "/"),
              )
            ) {
              this.error("Unexpected recognition or server dependency in Studio");
            }
          }
        }
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    fs: {
      allow: [".", fileURLToPath(new URL("../../packages/contracts/features", import.meta.url))],
    },
  },
  // Isolated UI rehearsal without replacing the owner's installed Electron bundle.
  build: { outDir: process.env.SIGNLAB_STUDIO_TEST_BUILD ?? "dist" },
  test: { environment: "jsdom" },
});
