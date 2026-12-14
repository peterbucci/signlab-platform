// @vitest-environment node
import { describe, expect, it } from "vitest";
import { scoreReplay, type ReplaySession, type ReplayDecision } from "./replayScoring";

const session: ReplaySession = {
  sourceStartUs: 1_000_000,
  durationUs: 1_000_000,
  intervals: [
    { label: "hello", startUs: 1_000_000, endUs: 1_250_000 },
    { label: "yes", startUs: 1_250_000, endUs: 1_500_000 },
    { label: "inactive", startUs: 1_500_000, endUs: 1_750_000 },
    { label: "other", startUs: 1_750_000, endUs: 2_000_000 },
  ],
};
const sourceTimesUs = Array.from({ length: 20 }, (_, i) => i * 50_000);
const first: ReplayDecision = { id: 1, startUs: 0, endUs: 250_000, label: "hello" };
const second: ReplayDecision = { id: 2, startUs: 250_000, endUs: 500_000, label: "yes" };
const reference = { sourceTimesUs, decisions: [first, second] };
function score(...decisions: ReplayDecision[]) {
  return scoreReplay(session, { sourceTimesUs, decisions }, reference);
}

describe("frozen chronological target matching", () => {
  it("applies IoU >= 0.20 before checking labels and never reuses one merged prediction", () => {
    expect(score({ ...first, endUs: 50_000 }).correct).toBe(1);
    expect(score({ ...first, endUs: 49_999 }).correct).toBe(0);
    expect(score({ ...first, endUs: 500_000 })).toMatchObject({
      correct: 1,
      misses: 1,
      duplicates: 0,
    });
    const higher = score({ ...first, endUs: 225_000 }, { ...first, id: 3, label: "no" });
    expect(higher).toMatchObject({
      correct: 0,
      wrongLabel: 1,
      misses: 1,
      duplicates: 1,
      falseActivations: 0,
    });
    expect(higher.perPrompt[0]).toMatchObject({
      label: "hello",
      wrongLabel: 1,
      duplicates: 1,
      recall: 0,
    });
    expect(higher.perPrompt[1]?.recall).toBeNull();
  });
  it("breaks ties by earliest start then decision ID, regardless of array order", () => {
    const earliest = score(
      { ...first, startUs: 50_000 },
      { ...first, endUs: 200_000, id: 4, label: "no" },
    );
    expect(earliest.wrongLabel).toBe(1);
    const idTie = score({ ...first, id: 3, label: "no" }, first, second);
    expect(idTie).toMatchObject({ correct: 2, duplicates: 1, misses: 0 });
  });
  it("measures signed presentation latency and enforces both boundaries in paired comparisons", () => {
    const trial = score(
      { ...first, endUs: 200_000, presentedUs: 225_000 },
      { ...second, startUs: 301_000 },
    );
    expect(trial.presentation).toEqual({ count: 1, p95SignedUs: -25_000 });
    expect(trial.paired).toMatchObject({
      correct: 2,
      aligned: 1,
      agreement: 0.5,
      maxStartDriftUs: 51_000,
      maxEndDriftUs: 50_000,
    });
    expect(trial.paired?.perPrompt.find((row) => row.label === "yes")?.aligned).toBe(0);
    expect(score({ ...first, label: "no" }, second).paired?.agreement).toBe(0.5);
  });
  it("counts only false targets on known negative input and never reports an unknown rate as zero", () => {
    const trial = score(
      { ...first, label: "abstain" },
      { ...second, label: "other" },
      { ...first, id: 3, label: "inactive" },
      { ...first, id: 4, startUs: 500_000, endUs: 750_000 },
      { ...first, id: 5, startUs: 750_000, endUs: 900_000 },
    );
    expect(trial).toMatchObject({
      kinds: { inactive: 1, other: 1, abstain: 1 },
      misses: 2,
      falseActivations: 2,
      negativeUs: 500_000,
      falseOnNegative: { inactive: 1, other: 1 },
      falsePerNegativeHour: 14400,
    });
    expect(
      scoreReplay({ ...session, intervals: session.intervals.slice(0, 2) }, reference)
        .falsePerNegativeHour,
    ).toBeNull();
  });
});

describe("media timeline integrity", () => {
  it("uses one native 30 Hz frame for paired agreement and checks missing samples", () => {
    const native = { ...session, sourceFrameRate: 30 as const };
    const times = Array.from({ length: 30 }, (_, i) => Math.round((i * 1_000_000) / 30));
    const baseline = { ...reference, sourceTimesUs: times };
    const shifted = {
      sourceTimesUs: times,
      decisions: [
        { ...first, startUs: 33_334 },
        { ...second, endUs: 533_335 },
      ],
    };
    expect(scoreReplay(native, shifted, baseline)).toMatchObject({
      sourceFrameRate: 30,
      coverage: { complete: true, gaps: 0 },
      paired: { aligned: 1, correct: 2, agreement: 0.5 },
    });
    const partial = { ...baseline, sourceTimesUs: times.filter((_, i) => i !== 7 && i !== 29) };
    expect(scoreReplay(native, partial).coverage).toMatchObject({
      complete: false,
      gaps: 1,
      missingEnd: true,
    });
    expect(scoreReplay(session, reference).sourceFrameRate).toBe(20);
    expect(() => scoreReplay(native, baseline, reference)).toThrow("invalid_input");
    expect(() => scoreReplay({ ...native, durationUs: 1_000_001 }, baseline)).toThrow(
      "invalid_input",
    );
    expect(() => scoreReplay({ ...native, sourceFrameRate: 25 as 30 }, baseline)).toThrow(
      "invalid_input",
    );
    expect(() =>
      scoreReplay(native, { ...baseline, decisions: [{ ...second, presentedUs: 300_000 }] }),
    ).toThrow("invalid_input");
  });
  it("keeps unobserved annotations in the denominator, even if a stale decision spans them", () => {
    const trial = scoreReplay(session, { ...reference, sourceTimesUs: sourceTimesUs.slice(5, -1) });
    expect(trial).toMatchObject({
      truths: 2,
      misses: 1,
      unobserved: 1,
      correct: 1,
      falsePerNegativeHour: null,
      coverage: { complete: false, missingStart: true, missingEnd: true },
    });
    const missing = scoreReplay(session, { decisions: [], sourceTimesUs: [] });
    expect(missing).toMatchObject({
      truths: 2,
      misses: 2,
      unobserved: 2,
      coverage: { complete: false },
    });
  });
  it("flags interior coverage gaps and refuses an incomplete reference", () => {
    const partial = { ...reference, sourceTimesUs: sourceTimesUs.filter((at) => at !== 100_000) };
    expect(scoreReplay(session, partial).coverage).toMatchObject({ complete: false, gaps: 1 });
    expect(() => scoreReplay(session, reference, partial)).toThrow("replay.invalid_input");
  });
  it("rejects a loop, extra cycle, duplicate IDs and overlapping annotations", () => {
    for (const extra of [0, 950_000, 1_000_000])
      expect(() =>
        scoreReplay(session, { ...reference, sourceTimesUs: [...sourceTimesUs, extra] }),
      ).toThrow();
    expect(() => score(first, first)).toThrow();
    expect(() => score({ ...first, endUs: 0 })).toThrow();
    expect(() =>
      scoreReplay(
        { ...session, intervals: [...session.intervals, ...session.intervals] },
        reference,
      ),
    ).toThrow();
  });
  it("exports only aggregate fields", () => {
    const withSecrets = { ...session, id: "PRIVATE", video: "PRIVATE" };
    const input = { sourceTimesUs, decisions: [{ ...first, source: "PRIVATE" }] };
    const output = JSON.stringify(scoreReplay(withSecrets, input, reference));
    expect(output).not.toMatch(/PRIVATE|sourceTimesUs|decisions|intervals|presentedUs/);
  });
});
