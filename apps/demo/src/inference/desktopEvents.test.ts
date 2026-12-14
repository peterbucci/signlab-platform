import { describe, expect, it } from "vitest";

import overload from "../../resources/live-overload-v1.json";
import {
  absentBodyAnchors,
  absentHandSlots,
  LANDMARK_WORKER_PROTOCOL_VERSION,
  type LandmarkFrameMessage,
} from "../landmarks/protocol";
import { DesktopEventDetector } from "./desktopEvents";

function frame(id: number, z: number | null, fps = 30): LandmarkFrameMessage {
  const [first, second] = absentHandSlots();
  const relativeTimestampUs = Math.round((id * 1_000_000) / fps);
  const hand =
    z === null
      ? first
      : {
          ...first,
          present: true,
          trackingId: first.slotId,
          detectorIndex: 0,
          // Depth-only movement isolates the signal that a 2D projection misses.
          imageLandmarks: Array.from({ length: 21 }, (_, i) => ({
            x: 0.25 + i / 100,
            y: 0.3,
            z,
            visibility: null,
            presence: null,
          })),
        };
  return {
    type: "frame",
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    frameId: id,
    relativeTimestampUs,
    taskTimestampMs: Math.floor(relativeTimestampUs / 1000),
    valid: true,
    failureCount: 0,
    failureCode: null,
    invalidReason: null,
    processingMs: 0,
    hands: [hand, second],
    bodyAnchors: absentBodyAnchors(),
  };
}

describe("desktop motion segmentation", () => {
  // Original Python MotionSegmenter and LiveController on the same 300 ms
  // motion, preceded by half a second at rest. Frame IDs start at zero.
  it.each([
    [20, 13, 22],
    [30, 18, 30],
  ] as const)("reproduces the observed desktop window at %i FPS", (fps, start, end) => {
    const detector = new DesktopEventDetector();
    const stream = Array.from({ length: end + 1 }, (_, id) =>
      frame(id, Math.min(0.3, Math.max(0, id / fps - 0.5)) * 0.5, fps),
    );
    for (const observation of stream.slice(0, end)) {
      expect(detector.push(observation)).toBeNull();
      if (observation.frameId === start - 1) expect(detector.state).toBe("arming");
      if (observation.frameId === start) expect(detector.state).toBe("recording");
    }
    expect(detector.state).toBe("finalizing");
    expect(detector.push(stream[end]!)).toEqual({ frames: stream.slice(start) });
    expect(detector.state).toBe("cooldown");
  });

  it("counts missing hands toward the six quiet frames but never passes them to the model", () => {
    const detector = new DesktopEventDetector();
    for (let i = 0; i <= 12; i++) detector.push(frame(i, i * 0.02));
    for (let i = 13; i < 18; i++) expect(detector.push(frame(i, null))).toBeNull();
    const result = detector.push(frame(18, null));
    expect(result && result !== "overflow" && result.frames.map((f) => f.frameId)).toEqual([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);

    // The fifth cooldown frame still primes the next motion measurement.
    for (let i = 19; i <= 23; i++) expect(detector.push(frame(i, i * 0.02))).toBeNull();
    expect(detector.state).toBe("inactive");
    for (let i = 24; i <= 26; i++) detector.push(frame(i, i * 0.02));
    expect(detector.state).toBe("recording");
  });

  it("clears a partial start on disappearance and skips cooldown after a short clip", () => {
    const detector = new DesktopEventDetector();
    [0, 0.02, 0.04, null, 0.1, 0.12, 0.14].forEach((z, i) => detector.push(frame(i, z)));
    expect(detector.state).toBe("arming");
    detector.push(frame(7, 0.16));
    expect(detector.state).toBe("recording");
    // One stationary frame, one absent, then four visible. Re-entry has no prior.
    [0.16, null, 0.5, 0.5, 0.5, 0.5].forEach((z, i) =>
      expect(detector.push(frame(i + 8, z))).toBeNull(),
    );
    expect(detector.state).toBe("inactive");
  });

  it("matches the NumPy float32 reduction at the start threshold", () => {
    const detector = new DesktopEventDetector();
    // A double-precision mean stays under 0.003. The reference float32 result
    // for these 63 equal differences is 0.003000000724568963.
    const delta = 0.0029999997932463884;
    for (const [i, value] of [0, delta, 0, delta].entries()) {
      const observation = frame(i, value);
      const [first, second] = observation.hands;
      const points = first.imageLandmarks!.map((p) => ({ ...p, x: value, y: value }));
      detector.push({ ...observation, hands: [{ ...first, imageLandmarks: points }, second] });
    }
    expect(detector.state).toBe("recording");
    detector.reset();
    expect(detector.state).toBe("inactive");
  });

  it("discards an overflowing segment without emitting a truncated sign", () => {
    const detector = new DesktopEventDetector();
    const limit = overload.maximum_buffered_frames + 3;
    for (let i = 0; i < limit; i++) expect(detector.push(frame(i, (i % 2) * 0.02))).toBeNull();
    expect(detector.push(frame(limit, (limit % 2) * 0.02))).toBe("overflow");
    expect(detector.state).toBe("inactive");
  });
});
