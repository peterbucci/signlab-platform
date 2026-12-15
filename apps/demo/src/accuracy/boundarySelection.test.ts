import { describe, expect, it } from "vitest";
import { liveDesktopPlan, preprocessDesktopReplay } from "../inference/desktopPreprocessing";
import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import {
  automaticBounds,
  initialBounds,
  promptBounds,
  selectInterval,
  type Bounds,
} from "./boundarySelection";
import { diagnosticExport } from "./diagnosticExport";

function attempt(): ReviewAttempt {
  // Skipped callbacks and one missing hand inside the original clip.
  const frames = Array.from({ length: 18 }, (_, i): ReviewFrame => {
    const retained = i >= 3 && i <= 14 && i !== 8;
    return {
      seq: 100 + i * 2,
      timeUs: i * 50_000,
      gapUs: i === 0 ? null : 50_000,
      xyz: i === 8 ? null : Float32Array.from({ length: 63 }, (_, j) => (i * j + j) / 1000),
      retained,
      cooldown: false,
      motion: null,
      markers: [],
      state: retained ? "recording" : "inactive",
    };
  });
  const clip: ReviewClip = {
    first: 106,
    last: 128,
    finalized: 128,
    inPrompt: true,
    count: 11,
    status: "presented",
    predictions: [
      { modelId: "desktop-dense", label: "yes", score: 0.75, reason: "accepted_target" },
    ],
  };
  return {
    number: 1,
    cue: "yes",
    first: 102,
    last: 130,
    frames,
    clips: [clip],
    issues: [],
    truncated: false,
  };
}

function changeFrame(index: number, change: Partial<ReviewFrame>) {
  const source = attempt();
  return {
    ...source,
    frames: source.frames.map((f, i) => (i === index ? { ...f, ...change } : f)),
  };
}

function selected(source: ReviewAttempt, bounds: Bounds) {
  const result = selectInterval(source, bounds);
  if (!result.ok) throw new Error(result.reason);
  return result.replayFrames();
}

function rejection(source: ReviewAttempt, bounds: Bounds) {
  const result = selectInterval(source, bounds);
  if (result.ok) throw new Error("Expected the interval to be rejected");
  return result.reason;
}

describe("reviewed boundaries", () => {
  it("replays exactly the original retained observations including a 100 ms hand gap", () => {
    const source = attempt();
    const saved = diagnosticExport([source], ["desktop-dense"]).attempts[0]!;
    const original = saved.frames.filter((f) => saved.clips[0]!.inputSeq!.includes(f.seq));
    const bounds = initialBounds(source);
    expect(bounds).toEqual({ start: 3, end: 14 });
    const reviewed = selected(source, bounds);
    expect(reviewed).toEqual(original.map(({ seq, timeUs, xyz }) => ({ seq, timeUs, xyz })));
    expect(preprocessDesktopReplay(reviewed, liveDesktopPlan, "v1")).toEqual(
      preprocessDesktopReplay(original, liveDesktopPlan, "v1"),
    );
  });

  it("can recover a miss from tracked prompt frames without using detection state", () => {
    const source = attempt();
    const missed = {
      ...source,
      frames: source.frames.map((f) => ({ ...f, retained: false })),
      clips: [],
    };
    expect(automaticBounds(missed)).toBeUndefined();
    expect(promptBounds(source)).toEqual(promptBounds(missed));
    expect(initialBounds(missed)).toEqual({ start: 1, end: 15 });
    expect(selected(missed, initialBounds(missed))).toHaveLength(14);
  });

  it("includes preparation and settling when correcting a late start or an early cutoff", () => {
    const source = attempt();
    const before = diagnosticExport([source], ["desktop-dense"]);
    const early = selected(source, { start: 0, end: 14 });
    const late = selected(source, { start: 3, end: 17 });
    expect(early[0]).toMatchObject({ seq: 100, timeUs: 0 });
    expect(late.at(-1)).toMatchObject({ seq: 134, timeUs: 850000 });
    expect(diagnosticExport([source], ["desktop-dense"])).toEqual(before);
  });

  it("never substitutes a later detection for an incomplete first result", () => {
    const source = attempt();
    const clip = source.clips[0]!;
    const incomplete = { ...clip, count: 12 };
    expect(automaticBounds({ ...source, clips: [incomplete, clip] })).toBeUndefined();
    expect(
      automaticBounds({ ...source, clips: [{ ...incomplete, status: "unpresented" }, clip] }),
    ).toEqual({ start: 3, end: 14 });
    expect(automaticBounds({ ...source, clips: [{ ...clip, inPrompt: false }] })).toBeUndefined();
  });

  it.each([
    [-1, 12],
    [1, 18],
    [1.5, 14],
    [2, NaN],
    [14, 2],
  ])("rejects invalid markers %d to %d", (start, end) => {
    expect(selectInterval(attempt(), { start, end }).ok).toBe(false);
  });

  it("requires actual in-prompt observations and tracked endpoints", () => {
    const source = attempt();
    expect(rejection({ ...source, first: 116, last: 116 }, initialBounds(source))).toMatch(
      /prompt/,
    );
    expect(rejection({ ...source, frames: [] }, { start: 0, end: 0 })).toMatch(
      /No processed frames/,
    );
    for (const bounds of [
      { start: 8, end: 17 },
      { start: 0, end: 8 },
    ]) {
      expect(rejection(source, bounds)).toMatch(/visible hand/);
    }
  });

  it("counts tracked samples, not indexes or callbacks", () => {
    expect(rejection(attempt(), { start: 0, end: 9 })).toMatch(/10 tracked frames.*9/);
    expect(selected(attempt(), { start: 0, end: 10 })).toHaveLength(10);
  });

  it("rejects both camera and observation gaps over 100 ms, including a single microsecond", () => {
    for (const source of [
      changeFrame(9, { timeUs: 450001 }),
      changeFrame(14, { timeUs: 750001 }),
    ]) {
      expect(rejection(source, { start: 3, end: 14 })).toMatch(/100 ms/);
    }
  });

  it("does not stitch across a reset even on a missing-hand frame", () => {
    expect(rejection(changeFrame(8, { reset: true }), { start: 0, end: 17 })).toMatch(/reset/);
    expect(selected(changeFrame(2, { reset: true }), { start: 3, end: 14 })).toHaveLength(11);
  });

  it.each([
    { seq: 108 },
    { timeUs: 200000 },
    { timeUs: 1.2 },
    { seq: Infinity },
    { xyz: new Float32Array(62) },
    { xyz: new Float32Array(63).fill(NaN) },
  ])("rejects invalid frame metadata or landmarks", (change) => {
    expect(selectInterval(changeFrame(5, change), { start: 3, end: 14 }).ok).toBe(false);
  });
});
