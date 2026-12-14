import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { absentBodyAnchors, absentHandSlots, type LandmarkPoint } from "../landmarks/protocol";
import type { CandidateFrame } from "./candidatePreprocessing";
import { desktopRejection, preprocessDesktop } from "./desktopPreprocessing";

function syntheticHand(i: number): LandmarkPoint[] {
  return Array.from({ length: 21 }, (_, j) => ({
    x: 0.42 + 0.001 * (i * 7 + j * 4 + ((i * j) % 9)),
    y: 0.64 - 0.005 * j + 0.001 * ((i * 3 + j * j) % 17),
    z: -0.001 * (2 * j + ((i * j) % 7)),
    visibility: null,
    presence: null,
  }));
}

function frame(index: number, points: LandmarkPoint[] = syntheticHand(index)): CandidateFrame {
  const [first, second] = absentHandSlots();
  return {
    relativeTimestampUs: index * 50_000,
    valid: true,
    hands: [
      {
        ...first,
        trackingId: first.slotId,
        detectorIndex: 0,
        present: true,
        imageLandmarks: points,
        worldLandmarks: syntheticHand(0),
        handedness: "left",
        handednessConfidence: 0.95,
      },
      second,
    ],
    bodyAnchors: absentBodyAnchors(),
  };
}

function segment(count: number): CandidateFrame[] {
  return Array.from({ length: count }, (_, index) => frame(index));
}

describe("desktop pos_vel_handscale_smooth_30f", () => {
  // SHA-256 of the complete little-endian float32 output from the original live
  // apply_preprocess(plan, resample_sequence(syntheticHandRows, 30)), NumPy 2.2.2.
  it.each([
    [10, "f6330bb1bfee2d513565e8e3c3c394c32b7a278894c2817edfcf295c58b1c73c"],
    [30, "439b784e5e5eba5c8d0f87b96c939fda682c007cdcc9568be1679dbef1260ddc"],
    [43, "1fdb28d0b7e9653cba01bf58dc7928fd45161714fca26e7d36f64216650b3bd4"],
  ] as const)("matches every Python feature from %i observed frames", (length, digest) => {
    const values = preprocessDesktop(segment(length));
    expect(values).toHaveLength(30 * 126);
    expect(createHash("sha256").update(values).digest("hex")).toBe(digest);
  });

  it("keeps only hand observations and interpolates by sample index", () => {
    const observed = segment(10);
    const withGap = observed.map((sample, index) => ({
      ...sample,
      relativeTimestampUs: sample.relativeTimestampUs + (index >= 5 ? 50_000 : 0),
    }));
    withGap.splice(5, 0, { ...frame(5), hands: absentHandSlots() });
    expect(desktopRejection(withGap.slice(0, 10))).toBe("too_short");
    expect(desktopRejection(withGap)).toBeNull();
    expect(preprocessDesktop(withGap)).toEqual(preprocessDesktop(observed));
  });

  it("keeps detector 0 parity but rejects multiple tracked hands during live inference", () => {
    const observed = segment(17);
    const moved = observed.map((sample, index): CandidateFrame => {
      const [first, second] = sample.hands;
      return {
        ...sample,
        hands: [
          index % 2
            ? { ...first, detectorIndex: 1, imageLandmarks: syntheticHand(8) }
            : absentHandSlots()[0],
          { ...first, slotId: second.slotId, trackingId: second.slotId, handedness: "right" },
        ],
      };
    });
    expect(preprocessDesktop(moved)).toEqual(preprocessDesktop(observed));
    expect(desktopRejection(moved)).toBe("multiple_hands");
    const onlySecondSlot = moved.filter((_, i) => i % 2 === 0);
    expect(desktopRejection([...onlySecondSlot, ...onlySecondSlot])).toBeNull();
    expect(desktopRejection([...observed, ...onlySecondSlot])).toBe("multiple_hands");
  });

  it("rejects invalid timelines and incomplete or nonfinite image landmarks", () => {
    expect(() => preprocessDesktop([])).toThrow("desktop.preprocessing.empty_segment");
    expect(() => preprocessDesktop([frame(1), frame(1)])).toThrow("invalid_timeline");
    expect(() => preprocessDesktop([{ ...frame(0), valid: false }])).toThrow("invalid_timeline");
    expect(() => preprocessDesktop([frame(0, syntheticHand(0).slice(1))])).toThrow("invalid_hand");
    expect(() => preprocessDesktop([frame(0, syntheticHand(Number.NaN))])).toThrow(
      "invalid_landmarks",
    );
  });
});
