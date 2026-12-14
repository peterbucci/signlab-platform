// Load the same TypeScript sources and pinned JSON used by the demo. No HTTP listener.
import { createServer } from "vite";
const runner = await createServer({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: "silent",
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { replaySuite } = await runner.ssrLoadModule("/src/performance/controlledReplay.ts");
  process.stdout.write(JSON.stringify(await replaySuite(), null, 2) + "\n");
} finally {
  await runner.close();
}
