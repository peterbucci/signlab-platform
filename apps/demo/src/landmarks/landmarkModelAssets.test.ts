import { describe, expect, it, vi } from "vitest";

import landmarkerConfig from "../../resources/mediapipe-extraction-config-1.default.json";
import taskLock from "../../../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json";
import { loadLandmarkModelAssets, type LandmarkModelAssetEnvironment } from "./landmarkModelAssets";

const HAND_SIZE = landmarkerConfig.hand_task_asset.size_bytes;
const POSE_SIZE = landmarkerConfig.pose_task_asset.size_bytes;
const HAND_URL = "https://example.test/models/mediapipe/hand_landmarker.task";
const POSE_URL = "https://example.test/models/mediapipe/pose_landmarker_lite.task";
const RELEASE_HAND_URL = "https://example.test/signlab/models/mediapipe/hand_landmarker.task";
const RELEASE_POSE_URL = "https://example.test/signlab/models/mediapipe/pose_landmarker_lite.task";

function bytesForSha256(value: string): ArrayBuffer {
  const hex = value.replace("sha256:", "");
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16)).buffer;
}

function digestForSize(size: number): ArrayBuffer {
  return bytesForSha256(
    size === HAND_SIZE
      ? landmarkerConfig.hand_task_asset.sha256
      : landmarkerConfig.pose_task_asset.sha256,
  );
}

function mockSubtle(digest: SubtleCrypto["digest"]): SubtleCrypto {
  return { digest } as unknown as SubtleCrypto;
}

function environment(
  overrides: Partial<LandmarkModelAssetEnvironment> = {},
): LandmarkModelAssetEnvironment {
  return {
    fetch: vi.fn((url: URL) => {
      const size = [HAND_URL, RELEASE_HAND_URL].includes(url.href) ? HAND_SIZE : POSE_SIZE;
      return Promise.resolve(new Response(new Uint8Array(size)));
    }),
    subtle: mockSubtle(
      vi.fn((_algorithm: AlgorithmIdentifier, data: BufferSource) =>
        Promise.resolve(digestForSize(data.byteLength)),
      ),
    ),
    documentBaseUrl: "https://example.test/",
    ...overrides,
  };
}

async function expectedCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toThrow(code);
}

describe("loadLandmarkModelAssets", () => {
  it("uses the same task revisions and checksums as local staging", () => {
    expect(taskLock.browser_package).toEqual({
      name: landmarkerConfig.browser_package,
      version: landmarkerConfig.browser_package_version,
    });
    for (const spec of [landmarkerConfig.hand_task_asset, landmarkerConfig.pose_task_asset]) {
      expect(taskLock.tasks.find((task) => task.filename === spec.filename)).toMatchObject({
        revision: spec.model_revision,
        size_bytes: spec.size_bytes,
        sha256: spec.sha256,
      });
    }
  });

  it("discards task buffers if capture stops while they are loading", async () => {
    const injected = environment();
    const controller = new AbortController();
    const loading = loadLandmarkModelAssets(injected, controller.signal);
    controller.abort();
    await expectedCode(loading, "landmark.models.unavailable");
    expect(injected.fetch).toHaveBeenCalledWith(
      new URL(HAND_URL),
      expect.objectContaining({
        signal: controller.signal,
      }),
    );
  });

  it("loads the exact supplied pair after checking canonical sizes and digests", async () => {
    const injected = environment();

    const result = await loadLandmarkModelAssets(injected);

    expect(result.handModelBuffer.byteLength).toBe(HAND_SIZE);
    expect(result.poseModelBuffer.byteLength).toBe(POSE_SIZE);
    expect(injected.fetch).toHaveBeenCalledTimes(2);
    expect(injected.fetch).toHaveBeenNthCalledWith(1, new URL(HAND_URL), {
      redirect: "error",
      mode: "same-origin",
      signal: undefined,
    });
    expect(injected.fetch).toHaveBeenNthCalledWith(2, new URL(POSE_URL), {
      redirect: "error",
      mode: "same-origin",
      signal: undefined,
    });
  });

  it("never requests the pose asset for hand-only timing and still verifies hands", async () => {
    const injected = environment();
    const buffers = await loadLandmarkModelAssets(injected, undefined, true);
    expect(injected.fetch).toHaveBeenCalledTimes(1);
    expect(buffers.handModelBuffer.byteLength).toBe(HAND_SIZE);
    expect(buffers.poseModelBuffer.byteLength).toBe(0);
    const corrupt = environment({ subtle: mockSubtle(() => Promise.resolve(new ArrayBuffer(32))) });
    await expectedCode(
      loadLandmarkModelAssets(corrupt, undefined, true),
      "landmark.models.digest_mismatch",
    );
  });

  it("uses fixed same-origin, subpath-safe model URLs", async () => {
    const injected = environment({
      documentBaseUrl: "https://example.test/signlab/",
    });

    await loadLandmarkModelAssets(injected);

    expect(injected.fetch).toHaveBeenNthCalledWith(1, new URL(RELEASE_HAND_URL), {
      redirect: "error",
      mode: "same-origin",
      signal: undefined,
    });
    expect(injected.fetch).toHaveBeenNthCalledWith(2, new URL(RELEASE_POSE_URL), {
      redirect: "error",
      mode: "same-origin",
      signal: undefined,
    });
  });

  it.each([
    ["short", HAND_SIZE - 1],
    ["oversized streamed", HAND_SIZE + 1],
  ])("rejects a %s task without revealing its URL", async (_case, size) => {
    const injected = environment({
      fetch: vi.fn(() => Promise.resolve(new Response(new Uint8Array(size)))),
    });
    const promise = loadLandmarkModelAssets(injected);

    await expectedCode(promise, "landmark.models.size_mismatch");
    await expect(promise).rejects.not.toThrow("example.test");
  });

  it("rejects a digest mismatch", async () => {
    const injected = environment({
      subtle: mockSubtle(vi.fn(() => Promise.resolve(new Uint8Array(32).buffer))),
    });

    await expectedCode(loadLandmarkModelAssets(injected), "landmark.models.digest_mismatch");
  });

  it("rejects unavailable or failing cryptography with one stable code", async () => {
    const withoutCrypto = environment({ subtle: undefined });
    await expectedCode(
      loadLandmarkModelAssets(withoutCrypto),
      "landmark.models.environment.unsupported",
    );
    expect(withoutCrypto.fetch).not.toHaveBeenCalled();
    const subtle = mockSubtle(vi.fn(() => Promise.reject(new Error("implementation detail"))));
    await expectedCode(
      loadLandmarkModelAssets(environment({ subtle })),
      "landmark.models.environment.unsupported",
    );
  });

  it("sanitizes network and response failures", async () => {
    for (const fetch of [
      vi.fn(() => Promise.reject(new Error(`failed at ${HAND_URL}`))),
      vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
    ]) {
      const promise = loadLandmarkModelAssets(environment({ fetch }));
      await expectedCode(promise, "landmark.models.unavailable");
      await expect(promise).rejects.not.toThrow("example.test");
    }
  });
});
