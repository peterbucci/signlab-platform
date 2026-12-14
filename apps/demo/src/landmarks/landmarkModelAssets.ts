import landmarkerConfig from "../../resources/mediapipe-extraction-config-1.default.json";
import { readBoundedResponse } from "../network/readBoundedResponse";

export interface LandmarkModelAssetEnvironment {
  readonly fetch: (input: URL, init?: RequestInit) => Promise<Response>;
  readonly subtle?: SubtleCrypto;
  readonly documentBaseUrl?: string;
}

export interface LandmarkModelAssetBuffers {
  readonly handModelBuffer: ArrayBuffer;
  readonly poseModelBuffer: ArrayBuffer;
}

const TASKS = [landmarkerConfig.hand_task_asset, landmarkerConfig.pose_task_asset] as const;

class LandmarkModelAssetError extends Error {}

function fail(code: string): never {
  throw new LandmarkModelAssetError(code);
}

function digestString(buffer: ArrayBuffer): string {
  return `sha256:${Array.from(new Uint8Array(buffer), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")}`;
}

async function loadOne(
  task: (typeof TASKS)[number],
  environment: LandmarkModelAssetEnvironment,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let buffer: ArrayBuffer;
  try {
    const url = new URL(`models/mediapipe/${task.filename}`, environment.documentBaseUrl);
    const response = await environment.fetch(url, {
      redirect: "error",
      mode: "same-origin",
      signal,
    });
    if (!response.ok) fail("landmark.models.unavailable");
    buffer = await readBoundedResponse(response, task.size_bytes, () =>
      fail("landmark.models.size_mismatch"),
    );
  } catch (error) {
    if (error instanceof LandmarkModelAssetError) throw error;
    fail("landmark.models.unavailable");
  }
  if (buffer.byteLength !== task.size_bytes) fail("landmark.models.size_mismatch");

  let digest: ArrayBuffer;
  try {
    if (environment.subtle === undefined) fail("landmark.models.environment.unsupported");
    digest = await environment.subtle.digest("SHA-256", new Uint8Array(buffer));
  } catch {
    fail("landmark.models.environment.unsupported");
  }
  if (digestString(digest) !== task.sha256) fail("landmark.models.digest_mismatch");
  return buffer;
}

export async function loadLandmarkModelAssets(
  environment: LandmarkModelAssetEnvironment = {
    fetch: (input, init) => globalThis.fetch(input, init),
    subtle: globalThis.crypto?.subtle,
    documentBaseUrl: globalThis.location?.href,
  },
  signal?: AbortSignal,
  handOnly = import.meta.env.SIGNLAB_HAND_ONLY === true,
): Promise<LandmarkModelAssetBuffers> {
  if (signal?.aborted) fail("landmark.models.unavailable");
  if (environment.subtle === undefined) fail("landmark.models.environment.unsupported");
  const [handModelBuffer, poseModelBuffer] = await Promise.all([
    loadOne(TASKS[0], environment, signal),
    // The benchmark keeps the existing transferable message shape. Only an
    // explicitly hand-only worker will accept this empty pose buffer.
    handOnly ? new ArrayBuffer(0) : loadOne(TASKS[1], environment, signal),
  ]);
  if (signal?.aborted) fail("landmark.models.unavailable");
  return { handModelBuffer, poseModelBuffer };
}
