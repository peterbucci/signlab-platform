import { describe, expect, it, vi } from "vitest";

import type { LandmarkDetector } from "./mediapipeRuntime";
import {
  LANDMARK_WORKER_PROTOCOL_VERSION,
  absentBodyAnchors,
  type LandmarkWorkerOutputMessage,
  type ProcessLandmarkFrame,
} from "./protocol";
import type { HandDetection } from "./tracking";
import { LandmarkWorkerSession } from "./workerSession";

function frame() {
  const close = vi.fn();
  return { image: { close } as unknown as ImageBitmap, close };
}

function hand(detectorIndex: number, x: number, side: "left" | "right"): HandDetection {
  const points = Array.from({ length: 21 }, () => ({
    x,
    y: 0.5,
    z: 0,
    visibility: null,
    presence: null,
  }));
  return {
    detectorIndex,
    imageLandmarks: points,
    worldLandmarks: points,
    reportedHandedness: side,
    handednessConfidence: 0.9,
  };
}

function processMessage(
  image: ImageBitmap,
  frameId: number,
  taskTimestampMs: number,
): ProcessLandmarkFrame {
  return {
    type: "process-frame",
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    frameId,
    relativeTimestampUs: 0,
    taskTimestampMs,
    frame: image,
  };
}

describe("LandmarkWorkerSession", () => {
  it("keeps the desktop hand in the first slot across a jump and rejects unexpected hands", async () => {
    const output: LandmarkWorkerOutputMessage[] = [];
    const samples = [
      [hand(0, 0.1, "left")],
      [hand(0, 0.9, "right")],
      [],
      [hand(0, 0.5, "right"), hand(1, 0.9, "left")],
      [hand(0, 0.3, "right")],
    ];
    const close = vi.fn();
    const detector: LandmarkDetector = {
      infer: () => ({ hands: samples.shift()!, bodyAnchors: absentBodyAnchors() }),
      close,
    };
    const factory = vi.fn(() => Promise.resolve(detector));
    const session = new LandmarkWorkerSession(factory, (message) => output.push(message));
    await session.handle({
      type: "initialize",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      desktop: true,
      handModelBuffer: new ArrayBuffer(1),
      poseModelBuffer: new ArrayBuffer(0),
    });
    expect(factory).toHaveBeenCalledWith(expect.objectContaining({ desktop: true }));
    const count = samples.length;
    for (let i = 0; i < count; i++) {
      const captured = frame();
      await session.handle({
        ...processMessage(captured.image, i, 33 * i),
        relativeTimestampUs: 33_000 * i,
      });
      expect(captured.close).toHaveBeenCalledOnce();
    }
    const results = output.filter((message) => message.type === "frame");
    expect(results.map(({ valid }) => valid)).toEqual([true, true, true, false, true]);
    expect(results.map(({ hands }) => hands[0].imageLandmarks?.[0]?.x)).toEqual([
      0.1,
      0.9,
      undefined,
      undefined,
      0.3,
    ]);
    expect(results.every(({ hands }) => !hands[1].present)).toBe(true);
    await session.handle({ type: "stop", protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    { pause: "a four-second withdrawal", emptyFrames: 80, returnUs: 4_050_000 },
    { pause: "a source timestamp jump", emptyFrames: 0, returnUs: 100_001 },
  ])("assigns the next hand like a fresh clip after $pause", async ({ emptyFrames, returnUs }) => {
    async function capture(previous: HandDetection[]) {
      const output: LandmarkWorkerOutputMessage[] = [];
      let hands = previous;
      const detector: LandmarkDetector = {
        infer: () => ({ hands, bodyAnchors: absentBodyAnchors() }),
        close: vi.fn(),
      };
      const session = new LandmarkWorkerSession(
        () => Promise.resolve(detector),
        (message) => output.push(message),
      );
      await session.handle({
        type: "initialize",
        protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
        handModelBuffer: new ArrayBuffer(1),
        poseModelBuffer: new ArrayBuffer(1),
      });
      const submit = (index: number, timeUs: number) =>
        session.handle({
          ...processMessage(frame().image, index, Math.floor(timeUs / 1_000)),
          relativeTimestampUs: timeUs,
        });
      await submit(0, 0);
      hands = [];
      for (let i = 1; i <= emptyFrames; i++) await submit(i, i * 50_000);
      for (let i = 0; i <= 5; i++) {
        hands = [hand(0, 0.8 - i * 0.02, "right")];
        await submit(emptyFrames + 1 + i, returnUs + i * 50_000);
      }
      await session.handle({ type: "stop", protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION });
      return output.filter((message) => message.type === "frame").slice(-6);
    }
    const fresh = await capture([]);
    expect(fresh).toHaveLength(6);
    expect(fresh[0]).toMatchObject({ valid: true, hands: [{ present: true }, { present: false }] });
    const withHistory = await capture([hand(0, 0.2, "left"), hand(1, 0.8, "right")]);
    expect(withHistory.map((sample) => sample.hands)).toEqual(fresh.map((sample) => sample.hands));
  });

  it("initializes once, preserves identity through a failed frame, and releases resources", async () => {
    const outputs: LandmarkWorkerOutputMessage[] = [];
    const first = frame();
    const failed = frame();
    const third = frame();
    const infer = vi
      .fn<LandmarkDetector["infer"]>()
      .mockReturnValueOnce({
        hands: [hand(0, 0.2, "left"), hand(1, 0.8, "right")],
        bodyAnchors: absentBodyAnchors(),
      })
      .mockImplementationOnce(() => {
        throw new Error("private runtime detail");
      })
      .mockReturnValueOnce({
        hands: [hand(5, 0.78, "right")],
        bodyAnchors: absentBodyAnchors(),
      });
    const detectorClose = vi.fn();
    const detector: LandmarkDetector = { infer, close: detectorClose };
    const factory = vi.fn(() => Promise.resolve(detector));
    const session = new LandmarkWorkerSession(factory, (message) => outputs.push(message));

    await session.handle({
      type: "initialize",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      handModelBuffer: new ArrayBuffer(1),
      poseModelBuffer: new ArrayBuffer(1),
    });
    await session.handle(processMessage(first.image, 0, 0));
    await session.handle(processMessage(failed.image, 1, 1));
    await session.handle(processMessage(third.image, 2, 2));
    await session.handle({
      type: "stop",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    });

    expect(factory).toHaveBeenCalledTimes(1);
    expect(outputs.map(({ type }) => type)).toEqual([
      "ready",
      "frame",
      "frame",
      "frame",
      "stopped",
    ]);
    expect(outputs[2]).toMatchObject({
      valid: false,
      invalidReason: "task_inference_failed",
      failureCode: "extraction.runtime.inference.failed",
      failureCount: 1,
    });
    expect(outputs[3]).toMatchObject({
      valid: true,
      hands: [
        { slotId: "hand_0", present: false },
        { slotId: "hand_1", present: true, detectorIndex: 5 },
      ],
    });
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(failed.close).toHaveBeenCalledTimes(1);
    expect(third.close).toHaveBeenCalledTimes(1);
    expect(detectorClose).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(outputs)).not.toContain("private runtime detail");
  });

  it("rejects a timestamp outside the exact recurrence and still closes the frame", async () => {
    const outputs: LandmarkWorkerOutputMessage[] = [];
    const image = frame();
    const infer = vi.fn(() => ({ hands: [], bodyAnchors: absentBodyAnchors() }));
    const detector: LandmarkDetector = {
      infer,
      close: vi.fn(),
    };
    const session = new LandmarkWorkerSession(
      () => Promise.resolve(detector),
      (message) => outputs.push(message),
    );
    await session.handle({
      type: "initialize",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      handModelBuffer: new ArrayBuffer(1),
      poseModelBuffer: new ArrayBuffer(1),
    });

    await session.handle(processMessage(image.image, 0, 7));

    expect(outputs.at(-1)).toMatchObject({
      type: "failure",
      stage: "protocol",
      code: "extraction.protocol.invalid",
    });
    expect(infer).not.toHaveBeenCalled();
    expect(image.close).toHaveBeenCalledTimes(1);
  });
});
