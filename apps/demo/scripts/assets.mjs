// Derived from SignLab's pinned reference runner. The trust anchors are in the checkout,
// never in the operator-selected directory.
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

const readJson = async (file) => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
export const budgets = await readJson("../benchmark/budgets.v1.json");
export const { tasks } = await readJson(
  "../../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json",
);
export const comparisonModels = await readJson("../resources/comparison-models-v1.json");
export const sha256 = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const candidatePrefix = "/models/candidate/";

const { mediapipeTasks } = budgets;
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
export async function loadComparisons(root) {
  const models = new Map();
  for (const [id, spec] of Object.entries(comparisonModels)) {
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

// Every reviewed desktop checkpoint uses the original single-hand image landmarks.
export async function loadHandTask(root, allowDownload = false) {
  const task = tasks.find((entry) => entry.task_kind === "hand_landmarker");
  if (!task) throw new Error("demo.tasks.hand_missing");
  try {
    const bytes = await taskBytesFor(root, task, allowDownload);
    return bytes ? new Map([["/models/mediapipe/" + task.filename, bytes]]) : new Map();
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
}
