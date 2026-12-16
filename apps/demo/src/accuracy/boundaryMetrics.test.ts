import { describe, expect, it } from "vitest";

import { models, pairedSession } from "../test/pairedSession";
import { boundaryMetrics, type ScoredAttempt, type ScoredClip } from "./boundaryMetrics";
import { diagnosticExport } from "./diagnosticExport";
import { parseDiagnostics } from "./diagnosticImport";
import type { Gesture } from "./guidedTest";

function data() {
  const { attempts, report } = pairedSession();
  return parseDiagnostics(diagnosticExport(attempts, models, undefined, report));
}

function clip(first: number, last: number, label: Gesture, tcn = label): ScoredClip {
  return {
    first,
    last,
    finalized: last,
    waitUs: 198000,
    predictions: models
      .map((modelId) => ({
        modelId,
        label: modelId === "desktop-tcn" ? tcn : label,
        score: 0.89,
        inferenceMs: 0.11,
      }))
      .reverse(),
  };
}

function score(number: number, ...clips: ScoredClip[]): ScoredAttempt {
  return { number, clips, exclusion: null };
}

describe("boundary comparisons", () => {
  it("scores the first guess for each model, separates split and merge proxies, and reconciles all prompts", () => {
    const baseline = [
      score(2),
      score(3, clip(301, 322, "no")),
      score(4, clip(401, 410, "no")),
      score(5, clip(501, 510, "thank_you"), clip(513, 522, "hello")),
    ];
    const candidate = [
      score(5, clip(501, 522, "thank_you")),
      score(4, clip(401, 410, "no")),
      score(3, clip(301, 310, "hello", "no"), clip(313, 322, "no")),
      score(2, clip(201, 210, "hello")),
    ];
    const result = boundaryMetrics(data(), baseline, candidate, models);
    for (const { modelId, overall, bySign } of result.models) {
      const tcn = modelId === "desktop-tcn";
      expect(overall).toMatchObject({
        total: 10,
        matched: 4,
        excluded: 6,
        exclusions: { capture_missing: 6 },
        captured: { correct: 4, wrong: 2, missed: 3, extra: 1, unknown: 1 },
        baseline: { correct: 2, wrong: 1, missed: 1, extra: 1 },
        candidate: { correct: tcn ? 3 : 2, wrong: tcn ? 1 : 2, missed: 0, extra: 1 },
        gains: 1,
        regressions: tcn ? 0 : 1,
        splits: 1,
        merges: 1,
      });
      expect(bySign.find((row) => row.gesture === "hello")).toMatchObject({ gains: 1, matched: 1 });
      expect(bySign.find((row) => row.gesture === "no")).toMatchObject({
        splits: 1,
        candidate: { extra: 1 },
      });
      expect(bySign.find((row) => row.gesture === "thank_you")).toMatchObject({ merges: 1 });
      for (const row of bySign) {
        expect(row.matched + row.excluded).toBe(row.total);
        expect(row.candidate.correct + row.candidate.wrong + row.candidate.missed).toBe(
          row.matched,
        );
        expect(row.candidate.correct - row.baseline.correct).toBe(row.gains - row.regressions);
      }
    }
  });

  it("compares intervals across prompt boundaries without counting pre-roll as a merge", () => {
    const baseline = [score(3, clip(310, 400, "no")), score(4, clip(403, 420, "no"))];
    const merged = [score(3, clip(310, 420, "no")), score(4)];
    const separate = [
      score(3, clip(310, 399, "no")),
      score(4, { ...clip(400, 420, "no"), trigger: 403 }),
    ];
    expect(boundaryMetrics(data(), baseline, merged, models).models[0]!.overall.merges).toBe(1);
    expect(boundaryMetrics(data(), baseline, separate, models).models[0]!.overall.merges).toBe(0);
  });

  it("uses only matched control exposure, charges the entire wait and reports observed callback loss", () => {
    const file = data();
    const first = file.attempts[0]!;
    first.frames.splice(2, 1);
    first.frames[2]!.gapUs = 66000;
    const baseline = [
      score(6, clip(601, 610, "yes"), clip(613, 622, "no")),
      score(12, clip(1201, 1210, "no")),
    ];
    const candidate = [
      score(6, { ...clip(601, 610, "yes"), finalized: 618, waitUs: 264000 }),
      score(12),
    ];
    const result = boundaryMetrics(file, baseline, candidate, models);
    expect(result.frameCoverage).toMatchObject({
      callbacks: 249,
      processed: 248,
      skipped: 1,
      lossPercent: 100 / 249,
      excludedPrompts: 1,
      sourceLossPercent: null,
    });
    expect(result.simulatedWaitMs).toEqual({ count: 1, median: 264, p95: 264, max: 264 });
    expect(result.browserLatencyMs).toBeNull();
    expect(result.models[0]!.idle).toMatchObject({
      total: 1,
      matched: 1,
      seconds: 0.759,
      baseline: { falseActivations: 2, perMinute: 120 / 0.759 },
      candidate: { falseActivations: 1, perMinute: 60 / 0.759 },
    });
    expect(result.models[0]!.movement.candidate).toEqual({ falseActivations: 0, perMinute: 0 });
    file.attempts.find((row) => row.cue === "idle")!.frames[5]!.reset = true;
    const interrupted = boundaryMetrics(file, baseline, candidate, models);
    expect(interrupted.models[0]!.idle).toMatchObject({
      seconds: null,
      candidate: { falseActivations: 1, perMinute: null },
    });
    expect(interrupted.models[0]!.movement.seconds).toBe(0.759);
  });

  it("never publishes raw inputs, unknown strings or guesses from an incomplete comparison", () => {
    const file = data();
    file.attempts[0]!.truncated = true;
    const rows = [
      score(2, clip(201, 210, "hello")),
      { ...score(3), exclusion: "private-path" },
      score(4, { ...clip(401, 410, "no"), predictions: [] }, clip(413, 422, "yes")),
      { ...score(5), exclusion: "visibility_unknown" },
    ];
    const result = boundaryMetrics(file, rows, rows, models);
    expect(result.models[0]!.overall).toMatchObject({
      total: 10,
      matched: 0,
      excluded: 10,
      exclusions: {
        truncated: 1,
        unknown: 1,
        prediction_incomplete: 1,
        visibility_unknown: 1,
        capture_missing: 6,
      },
      candidate: { correct: 0, missed: 0 },
    });
    expect(result.simulatedWaitMs.p95).toBeNull();
    expect(result.models[0]!.idle).toMatchObject({
      captured: { falseActivations: 2, unknown: 0 },
      candidate: { falseActivations: 0, perMinute: null },
    });
    const json = JSON.stringify(result);
    expect(json).not.toMatch(
      /private-|0\.125|inferenceMs|timeUs|predictions|first|waitUs|xyz|clips|markers|number/,
    );
    expect(() => boundaryMetrics(file, rows, [...rows, rows[0]!], models)).toThrow(
      "benchmark.duplicateScore",
    );
  });
});
