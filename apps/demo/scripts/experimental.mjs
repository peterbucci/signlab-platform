import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import contract from "../resources/experimental-v1.json" with { type: "json" };
import { comparisonModels, readAsset } from "./assets.mjs";

const sourceHashes = [
  "runSha256",
  "checkpointSha256",
  "protocolSha256",
  "validationSha256",
  "selectionSha256",
  "replaySha256",
];
const digest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// The pin comes from the reviewed export, never from the directory being opened.
// Do not follow paths from the manifest or forward private provenance to the app.
export async function loadExperiment(root, pin) {
  try {
    if (!digest(pin)) throw new Error();
    const { size } = await lstat(join(root, "manifest.json"));
    if (size > 8192) throw new Error();
    const raw = await readAsset(root, "manifest.json", {
      size_bytes: size,
      sha256: "sha256:" + pin,
    });
    const { source, bytes, sha256, ...metadata } = JSON.parse(raw.toString("utf8"));
    if (
      !isDeepStrictEqual(metadata, contract) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > 2 * 1024 * 1024 ||
      !digest(sha256) ||
      Object.values(comparisonModels).some((model) => model.sha256 === "sha256:" + sha256) ||
      Object.keys(source).length !== sourceHashes.length ||
      !sourceHashes.every((key) => digest(source[key]))
    ) {
      throw new Error();
    }
    const model = await readAsset(root, contract.file, {
      size_bytes: bytes,
      sha256: "sha256:" + sha256,
    });
    return { model, sha256 };
  } catch {
    throw new Error("demo.candidate.invalid");
  }
}
