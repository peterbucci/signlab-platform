import { describe, expect, it } from "vitest";

import fixture from "../../fixtures/candidate-runtime-goldens-v1.json";
import type { CandidateFrame } from "../inference/candidatePreprocessing";
import { absentBodyAnchors, absentHandSlots, type HandSlot, type HandSlots } from "./protocol";
import { candidateQuality } from "./quality";

const [left, right] = fixture.preprocessingCases[0]!.frames[0]!.hands as unknown as HandSlots;
const [empty, second] = absentHandSlots();
const frame = (
  relativeTimestampUs: number,
  first: HandSlot = empty,
  other: HandSlot = second,
): CandidateFrame => ({
  relativeTimestampUs,
  hands: [first, other],
  valid: true,
  bodyAnchors: absentBodyAnchors(),
});

describe("candidateQuality", () => {
  it.each(fixture.preprocessingCases)("derives Python gap evidence for $id", (example) => {
    expect(candidateQuality(example.frames as unknown as CandidateFrame[])).toEqual(
      example.quality,
    );
  });

  it("bridges up to two internal missing frames with confident, matching endpoints", () => {
    const before = { ...left, handednessConfidence: 0.8 };
    const sample = (after: HandSlot) =>
      candidateQuality([
        frame(0),
        frame(33_333, before),
        frame(66_667),
        frame(100_000),
        frame(133_333, after),
        frame(166_667),
      ]);
    expect(sample(before)?.gaps).toEqual([
      {
        signal: "hand_0",
        decision: "interpolate_linear",
        leftObservedFrameIndex: 1,
        leftObservedTimestampUs: 33_333,
        rightObservedFrameIndex: 4,
        rightObservedTimestampUs: 133_333,
      },
    ]);
    expect(sample({ ...left, handednessConfidence: 0.799999 })?.gaps).toEqual([]);
    expect(sample({ ...left, handedness: "right" })?.gaps).toEqual([]);
  });

  it("preserves longer gaps and rejects invalid or discontinuous events", () => {
    const start = frame(0, left);
    const missing = frame(50_000);
    const end = frame(100_000, left);
    expect(candidateQuality([start, frame(25_000), missing, frame(75_000), end])?.gaps).toEqual([]);
    expect(candidateQuality([start, missing, frame(100_001, left)])?.gaps).toEqual([]);
    expect(candidateQuality([start, { ...missing, valid: false }, end])).toBeNull();
    expect(candidateQuality([start, frame(100_001, left)])).toBeNull();
    expect(candidateQuality([start, missing, missing, end])).toBeNull();
  });

  it("checks surrounding two-hand assignments even when a gap has matching labels", () => {
    const before = [frame(0, left, right), frame(20_000, left), frame(40_000), frame(60_000, left)];
    const swapped = frame(
      80_000,
      { ...left, handedness: right.handedness, imageLandmarks: right.imageLandmarks },
      { ...right, handedness: left.handedness, imageLandmarks: left.imageLandmarks },
    );
    expect(candidateQuality([...before, swapped])?.gaps).toEqual([]);
    const stationary = frame(
      80_000,
      { ...left, handedness: right.handedness },
      { ...right, handedness: left.handedness },
    );
    expect(candidateQuality([...before, stationary])?.gaps).toMatchObject([{ signal: "hand_0" }]);
  });

  it("keeps shoulder coverage separate and checks image and world confidence", () => {
    function shoulder(timeUs: number, visibility: number): CandidateFrame {
      const [anchor, ...rest] = absentBodyAnchors();
      const imagePoint = { x: 0.2, y: 0.4, z: 0, visibility: null, presence: null };
      const worldPoint = { ...imagePoint, visibility };
      return {
        ...frame(timeUs, left),
        bodyAnchors: [{ ...anchor, present: true, imagePoint, worldPoint }, ...rest],
      };
    }
    const sample = (visibility: number) =>
      candidateQuality([shoulder(0, 0.8), frame(33_333, left), shoulder(66_667, visibility)]);
    expect(sample(0.5)?.gaps).toMatchObject([{ signal: "left_shoulder" }]);
    expect(sample(0.49)?.gaps).toEqual([]);
  });
});
