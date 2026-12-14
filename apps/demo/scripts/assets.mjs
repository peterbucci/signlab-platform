// Derived from SignLab's pinned reference runner. The trust anchors are in the checkout,
// never in the operator-selected directory.
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

const readJson = async (file) => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
export const budgets = await readJson("../benchmark/budgets.v1.json");
export const { tasks } = await readJson("../resources/mediapipe-tasks-1.0.1.lock.json");
export const comparisonModels = await readJson("../resources/comparison-models-v1.json");
export const sha256 = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const candidatePrefix = "/models/candidate/";

const { candidateBundle, mediapipeTasks } = budgets;
const taskBytes = tasks.reduce((sum, task) => sum + task.size_bytes, 0);
if (taskBytes !== mediapipeTasks.expectedBytes || taskBytes > mediapipeTasks.maximumBytes) {
  throw new Error("demo.tasks.budget");
}

function verified(bytes, spec) {
  if (bytes.length !== spec.size_bytes || sha256(bytes) !== spec.sha256) {
    throw new Error("demo.asset.integrity");
  }
  return bytes;
}

export async function readAsset(root, relative, spec) {
  // Only portable names, real directories and regular files. Never serve by filesystem path.
  const parts = relative.split("/");
  if (parts.some((part) => !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part))) {
    throw new Error("demo.asset.path");
  }
  const filename = parts.pop();
  let directory = root;
  for (const part of ["", ...parts]) {
    directory = join(directory, part);
    if (!(await lstat(directory)).isDirectory()) throw new Error("demo.asset.path");
  }
  const path = join(directory, filename);
  const info = await lstat(path);
  if (!info.isFile()) throw new Error("demo.asset.path");
  if (info.size !== spec.size_bytes) throw new Error("demo.asset.integrity");
  return verified(await readFile(path), spec);
}

// Only reviewed model IDs can become routes. Missing exports are optional, while
// corruption of a staged export must never silently substitute another model.
export async function loadComparisons(root, handOnly = false) {
  const models = new Map();
  for (const [id, spec] of Object.entries(comparisonModels)) {
    // The desktop export consumes one hand. The GRU also needs pose landmarks.
    if (handOnly && id !== "desktop-dense") continue;
    try {
      const bytes = await readAsset(root, id + ".onnx", {
        size_bytes: spec.bytes,
        sha256: spec.sha256,
      });
      models.set(id, bytes);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return models;
}

async function downloadTask(task) {
  let response;
  try {
    response = await fetch(task.source_url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok || !response.body) return null;
    const bytes = Buffer.alloc(task.size_bytes);
    let offset = 0;
    for await (const chunk of response.body) {
      if (offset + chunk.length > bytes.length) throw new Error("demo.asset.integrity");
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return verified(bytes.subarray(0, offset), task);
  } catch (error) {
    // A network outage can still support preview. Corrupt downloads must fail closed.
    if (error.message === "demo.asset.integrity") throw error;
    return null;
  }
}

async function taskBytesFor(root, task, allowDownload) {
  try {
    return await readAsset(root, task.filename, task);
  } catch (error) {
    if (error.code === "ENOENT" && allowDownload) return downloadTask(task);
    throw error;
  }
}

// Only the reviewed hand-local primary bundle may skip pose. Updating the general
// release budget cannot implicitly opt a new model into this experiment.
export function trackingTasks(manifest, handOnly) {
  if (!handOnly) return tasks;
  const digest = (role) => manifest.assets.find((asset) => asset.role === role)?.sha256;
  if (
    digest("feature_plan") !==
      "sha256:e036ac13411efc5bba2c7a2f189968febf8526ee946d1b66f26bd967a788fe40" ||
    digest("model") !== "sha256:0ceac237a035aaf5ee7de48dd1819c543a3f4eb9c39f2813430bd403f8542ef3"
  )
    throw new Error("demo.tracking.incompatible");
  return tasks.filter((task) => task.task_kind === "hand_landmarker");
}

export async function loadAssets(bundleRoot, taskRoot, allowDownload = false, handOnly = false) {
  const files = new Map();
  try {
    // Check the independent pin before parsing any untrusted locator or asset size.
    const manifestBytes = await readAsset(bundleRoot, "manifest.json", {
      size_bytes: candidateBundle.manifestBytes,
      sha256: candidateBundle.manifestSha256,
    });
    const manifest = JSON.parse(manifestBytes);
    files.set(candidatePrefix + "manifest.json", manifestBytes);
    let total = manifestBytes.length;
    for (const asset of manifest.assets) {
      const bytes = await readAsset(bundleRoot, asset.locator.path, asset);
      total += bytes.length;
      files.set(candidatePrefix + asset.locator.path, bytes);
    }
    if (
      total !== candidateBundle.expectedBytes ||
      total > candidateBundle.maximumBytes ||
      sha256(files.get(candidatePrefix + "model.onnx")) !== candidateBundle.modelSha256
    ) {
      throw new Error("demo.bundle.invalid");
    }

    for (const task of trackingTasks(manifest, handOnly)) {
      const bytes = await taskBytesFor(taskRoot, task, allowDownload);
      if (bytes === null) return new Map();
      files.set("/models/mediapipe/" + task.filename, bytes);
    }
    return files;
  } catch (error) {
    // Missing inputs never expose a partial candidate to the browser.
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
}
