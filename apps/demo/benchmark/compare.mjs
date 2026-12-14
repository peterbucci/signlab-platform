// Each child runs the same checked reference runner in a fresh browser. Keep
// cold/warm pairs adjacent and rotate which desktop model runs first.
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { check } from "../browser/checks.mjs";
import { comparisonModels, loadComparisons } from "../scripts/assets.mjs";

const run = promisify(execFile);
const runner = fileURLToPath(new URL("./runReference.mjs", import.meta.url));

export function schedule({ pairs, models }) {
  check(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= 100, "benchmark.pairs.invalid");
  check(
    Array.isArray(models) &&
      models.length >= 2 &&
      new Set(models).size === models.length &&
      models.every((id) => typeof id === "string" && Object.hasOwn(comparisonModels, id)),
    "benchmark.models.invalid",
  );
  return Array.from({ length: pairs }, (_, i) => {
    const first = i % models.length;
    return [...models.slice(first), ...models.slice(0, first)];
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      pairs: { type: "string", default: "3" },
      seconds: { type: "string", default: "60" },
      model: { type: "string", multiple: true },
      canvas: { type: "boolean" },
      "paced-canvas": { type: "boolean" },
      visible: { type: "boolean" },
      video: { type: "string" },
      "comparison-root": { type: "string" },
      "task-root": { type: "string" },
    },
  });
  const { pairs, model, ...common } = values;
  const root = resolve(
    fileURLToPath(new URL("../", import.meta.url)),
    values["comparison-root"] ??
      process.env.SIGNLAB_COMPARISON_ROOT ??
      "../../artifacts/comparison",
  );
  const installed = await loadComparisons(root);
  const models = model ?? [...installed.keys()];
  check(
    models.every((id) => installed.has(id)),
    "benchmark.model.missing",
  );
  const args = Object.entries(common).map(([key, value]) =>
    typeof value === "boolean" ? "--" + key : "--" + key + "=" + value,
  );
  const rounds = [];
  let reference;
  for (const order of schedule({ pairs: Number(pairs), models })) {
    const round = [];
    for (const id of order) {
      const { stdout } = await run(
        process.execPath,
        [runner, "--pairs=1", ...args, "--model=" + id],
        {
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
      );
      const report = JSON.parse(stdout);
      reference ??= report;
      check(
        report.format === "signlab-browser-desktop/2" &&
          report.browser === reference.browser &&
          report.buildSha256 === reference.buildSha256 &&
          report.modelId === id &&
          report.modelSha256 === comparisonModels[id].sha256 &&
          report.delegate === "CPU" &&
          report.tracking === "single-hand" &&
          report.camera.frameRate === 30 &&
          report.generatedSource === reference.generatedSource &&
          report.forbiddenRequests === 0,
        "benchmark.comparison.mismatch",
      );
      round.push(report);
    }
    rounds.push(round);
  }
  process.stdout.write(
    JSON.stringify({ format: "signlab-desktop-comparison/1", models, rounds }) + "\n",
  );
}

if (import.meta.main) {
  main().catch(() => {
    // Child failure messages may include private command arguments.
    console.error(
      "Comparison requires at least two distinct, verified desktop model exports. Check each model separately.",
    );
    process.exitCode = 1;
  });
}
