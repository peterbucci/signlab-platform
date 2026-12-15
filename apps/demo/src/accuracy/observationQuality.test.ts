import { describe, expect, it } from "vitest";

import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import { selectInterval } from "./boundarySelection";
import { invalidClipReason, observationQuality, unscorableReason } from "./observationQuality";

function attempt(
  length: number,
  changes: Record<number, Partial<ReviewFrame>> = {},
): ReviewAttempt {
  return {
    number: 1,
    cue: "yes",
    first: 0,
    last: length - 1,
    frames: Array.from({ length }, (_, seq) => ({
      seq,
      timeUs: seq * 50_000,
      gapUs: seq ? 50_000 : null,
      xyz: new Float32Array(63),
      motion: null,
      state: "recording",
      retained: true,
      cooldown: false,
      markers: [],
      ...changes[seq],
    })),
    clips: [],
    issues: [],
    truncated: false,
  };
}

const missing = { xyz: null, retained: false };
const clip: ReviewClip = {
  first: 0,
  last: 9,
  finalized: 10,
  count: 10,
  inPrompt: true,
  status: "presented",
  predictions: [],
};

describe("tracking observations", () => {
  it("separates absent frames, absent hands and brief internal losses", () => {
    expect(observationQuality(attempt(0))).toMatchObject({
      noFrames: true,
      noHand: false,
      handLoss: false,
    });
    expect(observationQuality(attempt(1, { 0: missing }))).toMatchObject({
      noFrames: false,
      noHand: true,
      handLoss: false,
    });
    expect(observationQuality(attempt(3, { 1: missing }))).toEqual({
      noFrames: false,
      noHand: false,
      handLoss: true,
      gap: false,
      reset: false,
    });
  });

  it("ignores preparation, settling and time before the first active frame", () => {
    const source = attempt(8, {
      0: { reset: true },
      1: { ...missing, gapUs: 120_000 },
      5: missing,
      6: { reset: true, gapUs: 110_000 },
    });
    expect(observationQuality({ ...source, first: 1, last: 5 })).toEqual({
      noFrames: false,
      noHand: false,
      handLoss: false,
      gap: false,
      reset: false,
    });
  });

  it("flags frame and observation gaps over 100 ms, even across hand loss", () => {
    const source = attempt(3, { 1: missing, 2: { timeUs: 100001, reset: true } });
    expect(observationQuality(source)).toMatchObject({ handLoss: true, gap: true, reset: true });
    expect(observationQuality(attempt(2, { 1: { gapUs: 100001 } })).gap).toBe(true);
    expect(observationQuality(attempt(2, { 1: { timeUs: 100000 } })).gap).toBe(false);
  });
});

describe("automatic clip validity", () => {
  it("inspects extra detections independently of the first", () => {
    const extra = { ...clip, first: 10, last: 19, finalized: 20 };
    const source = { ...attempt(21, { 13: { reset: true } }), clips: [clip, extra] };
    expect(invalidClipReason(source, clip)).toBeUndefined();
    expect(invalidClipReason(source, extra)).toBe("reset");
    expect(invalidClipReason(source, { ...extra, status: "not submitted" })).toBe("notSubmitted");
    expect(invalidClipReason(source, { ...extra, status: "unpresented" })).toBe("notShown");
  });

  it("reports unavailable samples without substituting another hand or clip", () => {
    expect(invalidClipReason(attempt(9), clip)).toBe("incomplete");
    expect(invalidClipReason(attempt(10, { 0: { retained: false } }), clip)).toBe("incomplete");
    expect(invalidClipReason(attempt(10, { 3: missing }), clip)).toBe("incomplete");
    expect(invalidClipReason(attempt(10, { 2: { xyz: new Float32Array(62) } }), clip)).toBe(
      "incomplete",
    );
    expect(invalidClipReason(attempt(10, { 3: missing }), { ...clip, count: 9 })).toBe("short");
    expect(invalidClipReason(attempt(10, { 5: { gapUs: 100001 } }), clip)).toBe("gap");
    expect(invalidClipReason(attempt(11, { 3: missing }), { ...clip, last: 10 })).toBeUndefined();
  });
});

describe("review eligibility", () => {
  it("requires ten tracked samples and at least one from the prompt", () => {
    expect(unscorableReason(attempt(0))).toBe("incomplete");
    expect(unscorableReason(attempt(9))).toBe("short");
    expect(unscorableReason(attempt(10, { 4: missing }))).toBe("short");
    expect(unscorableReason({ ...attempt(12, { 5: missing }), first: 5, last: 5 })).toBe(
      "incomplete",
    );
    expect(unscorableReason({ ...attempt(10), first: 5, last: 5 })).toBeUndefined();
  });

  it("can restart at a gap and only after a reset or damaged frame", () => {
    expect(unscorableReason(attempt(11, { 1: { gapUs: 100001 } }))).toBeUndefined();
    expect(unscorableReason(attempt(11, { 1: { reset: true } }))).toBe("reset");
    expect(unscorableReason(attempt(11, { 1: { xyz: new Float32Array(62) } }))).toBe("incomplete");
    expect(unscorableReason(attempt(12, { 1: { reset: true } }))).toBeUndefined();
    expect(unscorableReason(attempt(12, { 5: missing, 6: missing }))).toBe("gap");
  });

  it("matches exhaustive marker validation when breaks occur in or around the prompt", () => {
    for (const change of [
      missing,
      { reset: true },
      { gapUs: 120000 },
      { xyz: new Float32Array(62) },
    ]) {
      for (let i = 0; i < 15; i++) {
        const source = { ...attempt(15, { [i]: change }), first: 4, last: 10 };
        const eligible = source.frames.some((_, start) =>
          source.frames.some(
            (_, end) => end - start >= 9 && selectInterval(source, { start, end }).ok,
          ),
        );
        expect(unscorableReason(source) === undefined).toBe(eligible);
      }
    }
  });
});
