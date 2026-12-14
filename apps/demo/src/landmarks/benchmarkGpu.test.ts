import { HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMediaPipeDetector } from "./mediapipeRuntime";
import { LANDMARK_WORKER_PROTOCOL_VERSION, type LandmarkWorkerOutputMessage } from "./protocol";
import { LandmarkWorkerSession } from "./workerSession";

const buffers = { handModelBuffer: new ArrayBuffer(1), poseModelBuffer: new ArrayBuffer(1) };
const init = {
  type: "initialize",
  protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
  ...buffers,
} as const;
const pointLists = { landmarks: [], worldLandmarks: [] };

function setup(renderer: string | null = "available") {
  const lost = vi.fn(() => false);
  const release = vi.fn();
  const gl = {
    getExtension: (key: string) =>
      key === "WEBGL_lose_context" ? { loseContext: release } : { UNMASKED_RENDERER_WEBGL: 42 },
    getParameter: () => renderer,
    isContextLost: lost,
  };
  const getContext = vi.fn(() => (renderer ? gl : null));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = getContext;
    },
  );
  const closeHand = vi.fn();
  const closePose = vi.fn();
  const detectForVideo = vi.fn(() => ({ ...pointLists, handedness: [] }));
  const hand = vi.spyOn(HandLandmarker, "createFromOptions").mockResolvedValue({
    detectForVideo,
    close: closeHand,
  } as unknown as HandLandmarker);
  const pose = vi.spyOn(PoseLandmarker, "createFromOptions").mockResolvedValue({
    detectForVideo: () => ({ ...pointLists, close: vi.fn() }),
    close: closePose,
  } as unknown as PoseLandmarker);
  return { getContext, lost, release, hand, pose, closeHand, closePose, detectForVideo };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("opt-in GPU timing", () => {
  it.each([
    [null, "unsupported"],
    ["ANGLE SwiftShader", "software"],
  ] as const)("never treats %s as hardware acceleration", async (renderer, reason) => {
    const gpu = setup(renderer);
    await expect(createMediaPipeDetector(buffers, false, true)).rejects.toMatchObject({ reason });
    expect(gpu.hand).not.toHaveBeenCalled();
    expect(gpu.pose).not.toHaveBeenCalled();
    expect(gpu.getContext).toHaveBeenCalledWith("webgl2", { failIfMajorPerformanceCaveat: true });
  });

  it("requires GPU options and distinct canvases and closes both after partial startup", async () => {
    const gpu = setup();
    gpu.pose.mockRejectedValueOnce(new Error("opaque native failure"));
    await expect(createMediaPipeDetector(buffers, false, true)).rejects.toMatchObject({
      reason: "initialization-failed",
    });
    for (const task of [gpu.hand, gpu.pose]) {
      expect(task.mock.calls[0]?.[1].baseOptions?.delegate).toBe("GPU");
      expect(task.mock.calls[0]?.[1].canvas).toBeInstanceOf(OffscreenCanvas);
    }
    expect(gpu.hand.mock.calls[0]?.[1].canvas).not.toBe(gpu.pose.mock.calls[0]?.[1].canvas);
    expect(gpu.release).toHaveBeenCalledTimes(2);
    expect(gpu.closeHand).toHaveBeenCalledOnce();
  });

  it("drops a result if its context dies during inference, then starts a fresh CPU session", async () => {
    const gpu = setup();
    const messages: LandmarkWorkerOutputMessage[] = [];
    const post = (message: LandmarkWorkerOutputMessage) => messages.push(message);
    const first = new LandmarkWorkerSession(
      (models) => createMediaPipeDetector(models, false, true),
      post,
    );
    await first.handle(init);
    gpu.detectForVideo.mockImplementationOnce(() => {
      gpu.lost.mockReturnValue(true);
      return { ...pointLists, handedness: [] };
    });
    const close = vi.fn();
    const input = {
      type: "process-frame",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      frameId: 0,
      relativeTimestampUs: 0,
      taskTimestampMs: 0,
      frame: { close } as unknown as ImageBitmap,
    } as const;
    await first.handle(input);
    expect(messages.map((m) => m.type)).toEqual(["ready", "failure", "stopped"]);
    expect(messages[0]).toMatchObject({ benchmarkGpu: "webgl2" });
    expect(messages[1]).toMatchObject({ benchmarkGpu: "context-lost" });
    expect(gpu.closeHand).toHaveBeenCalledOnce();
    expect(gpu.closePose).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();

    const second = new LandmarkWorkerSession(createMediaPipeDetector, post);
    await second.handle(init);
    await second.handle({ ...input, frame: { close: vi.fn() } as unknown as ImageBitmap });
    await second.handle({ type: "stop", protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION });
    expect(messages.slice(3).map((m) => m.type)).toEqual(["ready", "frame", "stopped"]);
    expect(gpu.hand.mock.calls[1]?.[1].baseOptions?.delegate).toBe("CPU");
    expect(messages[4]).toMatchObject({ valid: true, frameId: 0, failureCount: 0 });
  });
});
