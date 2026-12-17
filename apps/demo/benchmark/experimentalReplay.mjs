import { lstat, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { chromium } from "playwright";

import { comparisonModels, sha256 } from "../scripts/assets.mjs";
import { openOfflineReplay } from "./offlineReplay.mjs";
import { privateDestination } from "./pairedReplay.mjs";

async function readBounded(path, limit) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > limit) throw new Error("Invalid input file");
  const bytes = await readFile(path);
  if (bytes.length > limit) throw new Error("Input too large");
  return bytes;
}

// The reviewed export pins the exact #64 replay, including prompt order, frame
// membership and original results. A replacement replay and parity file must fail.
export function pairedInputs(manifestBytes, pin, replayBytes, parityBytes) {
  const manifest = JSON.parse(manifestBytes);
  const replay = JSON.parse(replayBytes);
  const parity = JSON.parse(parityBytes);
  if (
    sha256(manifestBytes) !== "sha256:" + pin ||
    sha256(replayBytes) !== "sha256:" + manifest.source.replaySha256 ||
    parity.manifestSha256 !== pin ||
    parity.replaySha256 !== manifest.source.replaySha256 ||
    parity.format !== "signlab-browser-parity/1" ||
    replay.format !== "signlab-paired-replay/1" ||
    replay.purpose !== "development" ||
    replay.detector !== "signlab-desktop-detection/1" ||
    "sha256:" + replay.originals["dense-459"] !== comparisonModels["desktop-dense"].sha256 ||
    ["signs", "idle", "movement"].some((key) => replay.missing[key] !== 0)
  )
    throw new Error("Mismatched development evidence");
  return {
    attempts: replay.attempts,
    parity: { absoluteTolerance: parity.absoluteTolerance, clips: parity.clips },
  };
}

async function main() {
  let browser;
  let stage = "arguments";
  try {
    const { values } = parseArgs({
      options: {
        "comparison-root": { type: "string" },
        "candidate-root": { type: "string" },
        "candidate-sha256": { type: "string" },
        replay: { type: "string" },
        parity: { type: "string" },
        output: { type: "string" },
      },
    });
    const output = await privateDestination(values.output);
    const candidateRoot = resolve(values["candidate-root"]);
    const candidateSha256 = values["candidate-sha256"];
    if (!candidateSha256 || !values.replay || !values.parity) throw new Error();
    stage = "verified offline worker setup";
    browser = await chromium.launch();
    const { page, checkRequests } = await openOfflineReplay(browser, values["comparison-root"], {
      candidateRoot,
      candidateSha256,
    });
    stage = "private evidence checks";
    const inputs = pairedInputs(
      await readBounded(join(candidateRoot, "manifest.json"), 8192),
      candidateSha256,
      await readBounded(values.replay, 64 * 1024 * 1024),
      await readBounded(values.parity, 2 * 1024 * 1024),
    );
    stage = "paired prediction and probability checks";
    const report = await page.evaluate((data) => window.runPairedReplay(data), inputs);
    await page.context().close();
    checkRequests();
    stage = "writing new aggregate JSON";
    await writeFile(output, JSON.stringify(report) + "\n", { flag: "wx", mode: 0o600 });
    console.log(
      "Verified the original and experimental predictions offline. Review the aggregate report before sharing.",
    );
  } catch {
    // Playwright exceptions can contain private paths and observations.
    console.error("Experimental replay failed during " + stage + ".");
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
