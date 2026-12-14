// Each child runs the same checked reference runner in a fresh browser. Keep
// cold/warm pairs adjacent and alternate which configuration runs first.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { check } from "../browser/checks.mjs";

const run = promisify(execFile);
const runner = fileURLToPath(new URL("./runReference.mjs", import.meta.url));

export function schedule({ pairs, contrast = "pose", handOnly = false }) {
  check(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= 100, "benchmark.pairs.invalid");
  check(
    contrast === "delegate" || (contrast === "pose" && !handOnly),
    "benchmark.contrast.invalid",
  );
  const fixed = handOnly ? ["--hand-only"] : [];
  const variants = contrast === "pose" ? [[], ["--hand-only"]] : [fixed, [...fixed, "--gpu"]];
  return Array.from({ length: pairs }, (_, i) => (i % 2 ? [...variants].reverse() : variants));
}

async function main() {
  const { values } = parseArgs({
    options: {
      pairs: { type: "string", default: "3" },
      seconds: { type: "string", default: "60" },
      contrast: { type: "string", default: "pose" },
      canvas: { type: "boolean" },
      visible: { type: "boolean" },
      "hand-only": { type: "boolean" },
      video: { type: "string" },
      "bundle-root": { type: "string" },
      "task-root": { type: "string" },
    },
  });
  const { pairs, contrast, "hand-only": handOnly, ...common } = values;
  const args = Object.entries(common).map(([key, value]) =>
    typeof value === "boolean" ? "--" + key : "--" + key + "=" + value,
  );
  const rounds = [];
  const builds = new Map();
  let reference;
  for (const order of schedule({ pairs: Number(pairs), contrast, handOnly })) {
    const round = [];
    for (const flags of order) {
      const { stdout } = await run(process.execPath, [runner, "--pairs=1", ...args, ...flags], {
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      const report = JSON.parse(stdout);
      reference ??= report;
      check(
        report.browser === reference.browser &&
          report.manifestSha256 === reference.manifestSha256 &&
          report.requestedDelegate === (flags.includes("--gpu") ? "GPU" : "CPU") &&
          report.tracking === (flags.includes("--hand-only") ? "hands" : "hands-and-pose") &&
          report.forbiddenRequests === 0,
        "benchmark.comparison.mismatch",
      );
      if (!builds.has(report.tracking)) builds.set(report.tracking, report.buildSha256);
      check(builds.get(report.tracking) === report.buildSha256, "benchmark.build.changed");
      round.push(report);
    }
    rounds.push(round);
  }
  process.stdout.write(
    JSON.stringify({ format: "signlab-tracking-comparison/1", contrast, rounds }) + "\n",
  );
}

if (import.meta.main) {
  main().catch(() => {
    // Child failure messages may include private command arguments.
    console.error("Comparison failed. Check each reference configuration separately.");
    process.exitCode = 1;
  });
}
