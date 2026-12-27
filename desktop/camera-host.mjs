import { resolve } from "node:path";
import { startLocal } from "../apps/demo/scripts/local.mjs";

// The desktop launcher sets cwd to apps/demo. An explicit task root disables downloads.
process.once("disconnect", () => process.exit(0));
await startLocal({
  taskRoot: resolve("../../artifacts/mediapipe"),
  comparisonRoot: resolve("../../artifacts/comparison"),
  port: 4176,
});
process.send("ready");
