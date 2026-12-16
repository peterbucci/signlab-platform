import { describe, expect, it } from "vitest";

import { models, pairedSession, review } from "../test/pairedSession";
import { saveReview } from "./boundaryReview";
import { analyzeSession } from "./pairedAnalysis";

describe("paired recognition analysis", () => {
  it("counts a rejected short segment without counting it as a clean recovery", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const missed = attempts[0]!;
    attempts[0] = {
      ...missed,
      frames: missed.frames.map((frame, i) =>
        i === 3 ? { ...frame, discardReason: "too_short" } : frame,
      ),
    };
    entries.set(2, saveReview(undefined, review(attempts[0], "hello", true)));
    const result = analyzeSession(report, prompts, attempts, entries);
    expect(result.models[0]!.bySign[0]).toMatchObject({
      invalidClips: 1,
      invalidReasons: { short: 1 },
      recoveredMisses: 1,
      ambiguous: 1,
    });
    expect(result.recommendation.signals.boundaries).toBe(2);
  });
  it("counts signals once per prompt across models and treats ties as inconclusive", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const recommendation = () => analyzeSession(report, prompts, attempts, entries).recommendation;
    expect(recommendation()).toEqual({
      experiment: "boundaries",
      signals: { boundaries: 3, classification: 1, tracking: 0 },
    });
    entries.delete(2);
    entries.delete(3);
    expect(recommendation().experiment).toBe("collect");
    // All three models now repeat the same error on the remaining wrong prompt.
    const first = entries.get(4)!.first!;
    entries.set(
      4,
      saveReview(undefined, {
        ...first,
        predictions: first.predictions.map((p) => ({ ...p, label: "no" })),
      }),
    );
    expect(recommendation().experiment).toBe("classification");
    entries.clear();
    expect(recommendation().experiment).toBe("collect");
    attempts[0] = {
      ...attempts[0]!,
      frames: attempts[0]!.frames.map((f, i) => (i === 3 ? { ...f, xyz: null } : f)),
    };
    expect(recommendation()).toEqual({
      experiment: "tracking",
      signals: { boundaries: 0, classification: 0, tracking: 1 },
    });
  });

  it("retains a recovered miss with a brief hand loss but treats its cause as ambiguous", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const source = attempts[0]!;
    const window = {
      ...source,
      frames: source.frames.map((f, i) => (i === 3 ? { ...f, xyz: null } : f)),
    };
    attempts[0] = window;
    entries.set(2, saveReview(undefined, { ...review(window, "hello", true), count: 10 }));
    const result = analyzeSession(report, prompts, attempts, entries);
    expect(result.recommendation.signals).toEqual({
      tracking: 1,
      boundaries: 2,
      classification: 1,
    });
    for (const m of result.models)
      expect(m.bySign[0]).toMatchObject({
        pairs: 1,
        recoveredMisses: 1,
        ambiguous: 1,
        boundarySensitive: 0,
        tracking: { handLoss: 1 },
      });
  });
  it("uses stable prompt numbers and the first blinded score on identical denominators", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const result = analyzeSession(report, prompts, attempts.reverse(), entries);
    expect(result.models.map((row) => row.modelId)).toEqual(models);
    for (const { modelId, overall, bySign, idle, movement } of result.models) {
      const tcn = modelId === "desktop-tcn";
      expect(overall).toMatchObject({
        attempts: 10,
        correct: 4,
        wrong: 3,
        missed: 3,
        extra: 1,
        pairs: 4,
        pairedMisses: 1,
        automaticCorrect: 2,
        reviewedCorrect: tcn ? 3 : 2,
        automaticAccuracy: 0.5,
        reviewedAccuracy: tcn ? 0.75 : 0.5,
        boundarySensitive: tcn ? 2 : 1,
        persistentWrong: tcn ? 0 : 1,
        improved: tcn ? 2 : 1,
        worsened: 1,
        unchanged: tcn ? 1 : 2,
        recoveredMisses: 1,
        exploratory: 2,
        excluded: 6,
        exclusions: { notRecorded: 1, short: 1, unreviewed: 4 },
      });
      expect(bySign.find((sign) => sign.gesture === "hello")).toMatchObject({
        attempts: 2,
        missed: 2,
        pairs: 1,
        recoveredMisses: 1,
        excluded: 1,
        exclusions: { short: 1 },
      });
      expect(bySign.find((sign) => sign.gesture === "please")).toMatchObject({
        attempts: 2,
        pairs: 0,
        automaticAccuracy: null,
        reviewedAccuracy: null,
        exploratory: 1,
        excluded: 2,
        exclusions: { notRecorded: 1, unreviewed: 1 },
      });
      expect([idle, movement]).toEqual([2, 1]);
      for (const sign of bySign) {
        expect(sign.correct + sign.wrong + sign.missed).toEqual(sign.attempts);
        expect(sign.improved + sign.worsened + sign.unchanged).toEqual(sign.pairs);
        expect(sign.pairs + sign.excluded).toEqual(sign.attempts);
        expect(Object.values(sign.exclusions).reduce((sum, n) => sum + n, 0)).toBe(sign.excluded);
      }
    }
  });

  it("excludes both copies of a duplicate capture and rejects a duplicate scoring record", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const duplicate = [...attempts, attempts[0]!];
    const result = analyzeSession(report, prompts, duplicate, entries);
    expect(result.models[0]!.overall).toMatchObject({
      attempts: 10,
      pairs: 3,
      excluded: 7,
      exclusions: { duplicate: 1 },
      recoveredMisses: 0,
    });
    prompts[1] = { ...prompts[1]!, number: prompts[0]!.number };
    expect(() => analyzeSession(report, prompts, attempts, entries)).toThrow(
      "analysis.session.invalid",
    );
  });

  it("rejects a different source or model version even if prompt numbers match", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    entries.set(2, pairedSession().entries.get(2)!);
    const first = entries.get(3)!.first!;
    const identity = Object.assign({}, first.identity, { version: "2" });
    entries.set(3, saveReview(undefined, { ...first, identity }));
    const result = analyzeSession(report, prompts, attempts, entries);
    for (const row of result.models)
      expect(row.overall).toMatchObject({ pairs: 2, excluded: 8, exclusions: { mismatch: 2 } });
  });

  it("rejects an apparent regression on exactly the original frames", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const first = entries.get(3)!.first!;
    entries.set(3, saveReview(undefined, { ...first, bounds: { start: 1, end: 10 }, count: 10 }));
    const result = analyzeSession(report, prompts, attempts, entries);
    expect(result.models[0]!.overall).toMatchObject({
      pairs: 3,
      worsened: 0,
      exclusions: { changedResult: 1 },
    });
  });

  it("keeps invalid automatic inputs and truncated windows in full-session counts", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const original = attempts[1]!;
    attempts[1] = { ...original, clips: [{ ...original.clips[0]!, count: 11 }] };
    attempts[2] = { ...attempts[2]!, truncated: true };
    entries.set(3, saveReview(undefined, review(attempts[1], "yes", true)));
    entries.set(4, saveReview(undefined, review(attempts[2], "no", true)));
    const result = analyzeSession(report, prompts, attempts, entries);
    expect(result.models[0]!.overall).toMatchObject({
      attempts: 10,
      correct: 4,
      wrong: 3,
      missed: 3,
      pairs: 2,
      invalidClips: 1,
      invalidReasons: { incomplete: 1 },
      exclusions: { invalidAutomatic: 1, truncated: 1 },
    });
  });

  it("keeps the original control durations and timing, excluding individual records from JSON", () => {
    const { report, prompts, attempts, entries } = pairedSession();
    const contaminated = {
      ...report,
      sessionId: "private-session",
      frames: { ...report.frames, source: "private-filename" },
      finalizationToPresentationMs: {
        ...report.finalizationToPresentationMs,
        samples: [15, 24, 36],
      },
    };
    const result = analyzeSession(contaminated, prompts, attempts, entries);
    expect(result).toMatchObject({
      format: "signlab-paired-analysis/1",
      purpose: "private-development",
      idleMs: 4010,
      movementMs: 4020,
      frames: report.frames,
      finalizationToPresentationMs: report.finalizationToPresentationMs,
    });
    const json = JSON.stringify(result);
    expect(json).not.toMatch(/private-(note|marker|session|filename)|0\.125/);
    expect(json).not.toMatch(
      /"(number|attemptId|seq|timeUs|xyz|markers|clips|samples|predictions|bounds|issues|identity|label|score)":/,
    );
    expect(json).not.toContain('"frames":[');
  });
});
