import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import corrected from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v2.json";
import goldens from "../../../../packages/contracts/desktop/feature-goldens.json";
import { verifyDesktopModel } from "../modelBundle/comparisonModels";
import { absentBodyAnchors, absentHandSlots, type LandmarkPoint } from "../landmarks/protocol";
import type { CandidateFrame } from "./candidatePreprocessing";
import {
  desktopRejection,
  LIVE_DESKTOP_VERSION,
  liveDesktopPlan,
  preprocessDesktop,
  preprocessDesktopReplay,
} from "./desktopPreprocessing";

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
  // SHA-256 covers all 3,780 little-endian float32 features. V1 hashes came
  // from the original Python live controller. V2 shares the worker fixtures.
  for (const version of ["v1", "v2"] as const) {
    it.each([10, 30, 43] as const)(version + " matches Python for %i observed frames", (length) => {
      const values = preprocessDesktop(segment(length), version);
      expect(values).toHaveLength(30 * 126);
      expect(createHash("sha256").update(values).digest("hex")).toBe(goldens[version][length]);
      // The private format stores the selected float32 XYZ observations only.
      const saved = Array.from({ length }, (_, i) => ({
        seq: 100 + i * 2,
        timeUs: 500_000 + i * 50_000,
        xyz: syntheticHand(i).flatMap(({ x, y, z }) => [x, y, z].map(Math.fround)),
      }));
      const plan = version === "v1" ? liveDesktopPlan : corrected;
      const replay = preprocessDesktopReplay(saved, plan, version);
      expect(createHash("sha256").update(replay).digest("hex")).toBe(goldens[version][length]);
      expect(() => preprocessDesktopReplay(saved, plan, version === "v1" ? "v2" : "v1")).toThrow(
        "comparison.preprocessing.invalid",
      );
    });
    it(version + " rejects fewer than ten observations", () => {
      expect(() => preprocessDesktop(segment(9), version)).toThrow("too_short");
    });
  }

  it.each([10, 30, 43])("centers every XYZ joint before scaling for %i samples", (length) => {
    // Translate the same float32 inputs as the training test before interpolation.
    const shifted = Array.from({ length }, (_, i) =>
      frame(
        i,
        syntheticHand(i).map((point) => ({
          ...point,
          x: Math.fround(point.x) - Math.fround(0.05),
          y: Math.fround(point.y) + Math.fround(0.03),
          z: Math.fround(point.z) + Math.fround(0.1),
        })),
      ),
    );
    const original = preprocessDesktop(segment(length), "v2");
    const translated = preprocessDesktop(shifted, "v2");
    // Decimal coordinates round when converted to and interpolated in float32.
    const errors = translated.map((value, i) => Math.abs(value - original[i]!));
    expect(Math.max(...errors)).toBeLessThanOrEqual(5e-5);
    for (let i = 0; i < 30; i++) {
      for (const offset of [0, 63]) {
        const start = i * 126 + offset;
        expect([...original.slice(start, start + 3)]).toEqual([0, 0, 0]);
      }
    }
  });

  it("keeps a collapsed hand finite and rejects unknown versions", () => {
    const collapsed = segment(10).map((_, i) =>
      frame(i, syntheticHand(i).fill(syntheticHand(i)[0]!)),
    );
    expect(preprocessDesktop(collapsed, "v2").every((value) => value === 0)).toBe(true);
    expect(() => preprocessDesktop(collapsed, "v3" as "v2")).toThrow("invalid_version");
  });

  it.each(["desktop-dense", "desktop-tcn", "desktop-lstm"] as const)(
    "refuses v2 for %s even though the tensor shape is identical",
    async (modelId) => {
      expect(LIVE_DESKTOP_VERSION).toBe("v1");
      expect(liveDesktopPlan.format).toBe("signlab-desktop-preprocessing/1");
      await expect(
        verifyDesktopModel(modelId, new ArrayBuffer(0), corrected.format),
      ).rejects.toThrow("comparison.preprocessing.invalid");
      await expect(
        verifyDesktopModel(modelId, new ArrayBuffer(0), liveDesktopPlan.format),
      ).rejects.toThrow("comparison.asset.invalid");
    },
  );

  it("keeps only hand observations and interpolates by sample index", () => {
    const observed = segment(10);
    const withGap = observed.map((sample, index) => ({
      ...sample,
      relativeTimestampUs: sample.relativeTimestampUs + (index >= 5 ? 50_000 : 0),
    }));
    withGap.splice(5, 0, { ...frame(5), hands: absentHandSlots() });
    expect(desktopRejection(withGap.slice(0, 10))).toBe("too_short");
    expect(desktopRejection(withGap)).toBeNull();
    for (const version of ["v1", "v2"] as const) {
      expect(preprocessDesktop(withGap, version)).toEqual(preprocessDesktop(observed, version));
    }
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
    expect(preprocessDesktop(moved, "v1")).toEqual(preprocessDesktop(observed, "v1"));
    expect(desktopRejection(moved)).toBe("multiple_hands");
    const onlySecondSlot = moved.filter((_, i) => i % 2 === 0);
    expect(desktopRejection([...onlySecondSlot, ...onlySecondSlot])).toBeNull();
    expect(desktopRejection([...observed, ...onlySecondSlot])).toBe("multiple_hands");
  });

  it.each(["v1", "v2"] as const)(
    "%s rejects invalid timelines and incomplete or nonfinite image landmarks",
    (version) => {
      expect(() => preprocessDesktop([], version)).toThrow("desktop.preprocessing.empty_segment");
      expect(() => preprocessDesktop([frame(1), frame(1)], version)).toThrow("invalid_timeline");
      expect(() => preprocessDesktop([{ ...frame(0), valid: false }], version)).toThrow(
        "invalid_timeline",
      );
      expect(() => preprocessDesktop([frame(0, syntheticHand(0).slice(1))], version)).toThrow(
        "invalid_hand",
      );
      expect(() => preprocessDesktop([frame(0, syntheticHand(Number.NaN))], version)).toThrow(
        "invalid_landmarks",
      );
    },
  );
});
