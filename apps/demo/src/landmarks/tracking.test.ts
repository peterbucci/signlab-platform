import { describe, expect, it } from "vitest";

import type { LandmarkPoint, ReportedHandedness } from "./protocol";
import { HandIdentityTracker, type HandDetection } from "./tracking";

function point(x: number): LandmarkPoint {
  return { x, y: 0.5, z: 0, visibility: null, presence: null };
}

function hand(
  detectorIndex: number,
  x: number,
  reportedHandedness: ReportedHandedness,
): HandDetection {
  const landmarks = Array.from({ length: 21 }, () => point(x));
  return {
    detectorIndex,
    imageLandmarks: landmarks,
    worldLandmarks: landmarks,
    reportedHandedness,
    handednessConfidence: 0.9,
  };
}

function indices(result: ReturnType<HandIdentityTracker["track"]>): Array<number | null> {
  return result.map((detection) => detection?.detectorIndex ?? null);
}

describe("HandIdentityTracker", () => {
  it("initializes from geometry and keeps identities when detector order reverses", () => {
    const tracker = new HandIdentityTracker();

    expect(indices(tracker.track([hand(3, 0.8, "right"), hand(9, 0.2, "left")], 0))).toEqual([
      9, 3,
    ]);
    expect(indices(tracker.track([hand(0, 0.78, "right"), hand(1, 0.22, "left")], 33_333))).toEqual(
      [1, 0],
    );
  });

  it("uses handedness to resolve otherwise equal spatial assignments", () => {
    const tracker = new HandIdentityTracker();
    tracker.track([hand(0, 0.4, "left"), hand(1, 0.6, "right")], 0);

    expect(indices(tracker.track([hand(0, 0.5, "right"), hand(1, 0.5, "left")], 33_333))).toEqual([
      1, 0,
    ]);
  });

  it("falls back deterministically when continuity is ambiguous", () => {
    const tracker = new HandIdentityTracker();
    tracker.track([hand(0, 0.25, "left"), hand(1, 0.75, "left")], 0);

    expect(indices(tracker.track([hand(7, 0.5, "left"), hand(4, 0.5, "left")], 33_333))).toEqual([
      4, 7,
    ]);
    expect(indices(tracker.track([hand(7, 0.7, "left"), hand(4, 0.3, "left")], 66_667))).toEqual([
      4, 7,
    ]);
  });

  it("retains identity through two missing frames within the policy bridge", () => {
    const tracker = new HandIdentityTracker();
    tracker.track([hand(0, 0.2, "left"), hand(1, 0.8, "right")], 0);

    expect(indices(tracker.track([], 33_333))).toEqual([null, null]);
    expect(indices(tracker.track([], 66_667))).toEqual([null, null]);
    expect(indices(tracker.track([hand(5, 0.78, "right")], 100_000))).toEqual([null, 5]);

    tracker.reset();
    expect(indices(tracker.track([hand(5, 0.78, "right")], 110_000))).toEqual([5, null]);
  });

  it.each([0, 1] as const)("expires a spurious detection without renumbering slot %i", (slot) => {
    const tracker = new HandIdentityTracker();
    const x = (position: number) => (slot === 0 ? position : 1 - position);
    tracker.track([hand(0, x(0.25), "left"), hand(1, x(0.52), "left")], 0);
    for (let i = 1; i <= 94; i++) {
      const position = x(0.25 + 0.025 * Math.max(i - 80, 0));
      expect(indices(tracker.track([hand(0, position, "left")], i * 50000))).toEqual(
        slot === 0 ? [0, null] : [null, 0],
      );
    }
  });

  it("forgets both hands after a broken signal even at high frame rates", () => {
    const tracker = new HandIdentityTracker();
    tracker.track([hand(0, 0.2, "left"), hand(1, 0.8, "right")], 0);
    for (const timestampUs of [16_667, 33_333, 50_000]) tracker.track([], timestampUs);
    expect(indices(tracker.track([hand(5, 0.78, "right")], 66_667))).toEqual([5, null]);
  });
});
