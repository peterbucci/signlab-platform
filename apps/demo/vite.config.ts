import { createHash } from "node:crypto";
import react from "@vitejs/plugin-react";
import { normalizePath } from "vite";
import { defineConfig } from "vitest/config";

// Only the verified local runner may provide the model URL and trust anchor via define.
if (Object.keys(process.env).some((key) => key.toUpperCase().startsWith("VITE_SIGNLAB_"))) {
  throw new Error("Unset VITE_SIGNLAB_* variables and use npm run demo for local recognition.");
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: "signlab-public-modules",
      apply: "build",
      enforce: "pre",
      // Check inputs before tree shaking, including styles, raw files and
      // deferred imports. The visitor example has no ML or private research dependencies.
      transform(source, id) {
        const path = normalizePath(id.split("?")[0] ?? "");
        const root = normalizePath(import.meta.dirname) + "/";
        if (path.startsWith("\0") || !path) return;
        const relative = path.startsWith(root) ? path.slice(root.length) : "";
        // Admit only the reviewed, standalone public projection. No raw imports or URLs.
        if (relative === "resources/public-study-v1.json") {
          if (
            id.includes("?") ||
            createHash("sha256").update(source).digest("hex") !==
              "b52f73ab2a5a71abadbab64e1cd050d93a266fb8eabbfc821610002c10b96d47"
          ) {
            this.error("Unreviewed public study data.");
          }
          return;
        }
        const sharedControl =
          relative === "src/ui/Controls.tsx" || relative === "src/ui/controls.css";
        if (sharedControl || /^src\/public\/.+\.(tsx?|css)$/.test(relative)) {
          // These forms can read files before they become module graph entries.
          const embedsAsset = path.endsWith(".css")
            ? /@import\b|url\s*\(/i.test(source)
            : /import\.meta\.url/.test(source);
          if (embedsAsset) this.error("Unreviewed visitor asset reference.");
          return;
        }
        if (
          relative === "index.html" ||
          /^node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser)\//.test(
            relative,
          )
        )
          return;
        this.error("Public build contains a module outside the visitor application.");
      },
      transformIndexHtml() {
        return [
          {
            tag: "meta",
            injectTo: "head-prepend",
            attrs: {
              "http-equiv": "Content-Security-Policy",
              content:
                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
            },
          },
        ];
      },
    },
  ],
  publicDir: false,
  envDir: false,
  build: { assetsInlineLimit: 0 },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
  },
});
