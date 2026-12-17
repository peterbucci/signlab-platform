import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import contract from "../resources/experimental-v1.json" with { type: "json" };
import { sha256 } from "./assets.mjs";

// Synthetic compatibility fixtures only. Private exports supply their own external pin.
export async function syntheticCandidate(t, bytes, overrides = {}) {
  const candidateRoot = await mkdtemp(join(tmpdir(), "signlab-candidate-test-"));
  t.after(() => rm(candidateRoot, { recursive: true, force: true }));
  const manifest = JSON.stringify({
    ...contract,
    bytes: bytes.length,
    sha256: sha256(bytes).slice(7),
    source: {
      runSha256: "a".repeat(64),
      checkpointSha256: "b".repeat(64),
      protocolSha256: "c".repeat(64),
      validationSha256: "d".repeat(64),
      selectionSha256: "e".repeat(64),
      replaySha256: "f".repeat(64),
    },
    ...overrides,
  });
  await writeFile(join(candidateRoot, "manifest.json"), manifest);
  await writeFile(join(candidateRoot, "candidate.onnx"), bytes);
  return { candidateRoot, candidateSha256: sha256(manifest).slice(7) };
}
