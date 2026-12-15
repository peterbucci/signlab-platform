import { describe, expect, it, vi } from "vitest";

import type { ReplayFrame } from "../inference/desktopPreprocessing";
import type { ReplayPrediction } from "../inference/replayInference";
import type { ModelId } from "../modelBundle/comparisonModels";
import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import { diagnosticExport } from "./diagnosticExport";
import { parseDiagnostics } from "./diagnosticImport";
import { replayDiagnostics, scoreTolerance } from "./diagnosticReplay";
import { planTest, type Cue } from "./guidedTest";

const models = ["desktop-dense", "desktop-tcn"] as const;

function attempt(number: number, cue: Cue, count = 1): ReviewAttempt {
  const first = number * 100;
  const frames: ReviewFrame[] = [];
  const clips: ReviewClip[] = [];
  for (let i = 0; i < count; i++) {
    const start = first + i * 20;
    for (let j = 0; j < 10; j++) {
      const seq = start + j * 2;
      frames.push({
        seq,
        timeUs: seq * 33000,
        gapUs: frames.length ? 66000 : null,
        xyz: new Float32Array(63).fill(seq / 10000),
        motion: 0.01,
        state: "recording",
        retained: true,
        cooldown: false,
        markers: [],
      });
    }
    clips.push({
      first: start,
      last: start + 18,
      finalized: start + 18,
      count: 10,
      status: "presented",
      inPrompt: true,
      predictions: models.map((modelId, index) => ({
        modelId,
        label: index === i ? "hello" : "no",
        score: 0.5,
        reason: "accepted_target",
      })),
    });
  }
  return { number, cue, first, last: first + 55, frames, clips, truncated: false, issues: [] };
}

function replay(attempts: ReviewAttempt[], ids: readonly ModelId[] = models, delta = 0) {
  const file = parseDiagnostics(JSON.parse(JSON.stringify(diagnosticExport(attempts, models))));
  const predict = vi.fn((frames: readonly ReplayFrame[]): Promise<ReplayPrediction[]> => {
    const extra = frames[0]!.seq % 100 === 20;
    // Return results in the opposite order to the recording.
    return Promise.resolve(
      ids
        .map((modelId): ReplayPrediction => ({
          modelId,
          label: (modelId === models[0]) !== extra ? "hello" : "no",
          score: 0.5 + delta,
          inferenceMs: 1.5,
        }))
        .reverse(),
    );
  });
  const run = replayDiagnostics(
    file,
    { predict, dispose: vi.fn() },
    ids,
    new AbortController().signal,
  );
  return { run, predict, file };
}

describe("fixed-clip comparisons", () => {
  it("matches by prompt and model ID, keeps misses and never scores the extra first", async () => {
    const { run, predict, file } = replay(
      [attempt(8, "no", 2), attempt(3, "hello"), attempt(6, "yes", 0)],
      models,
      scoreTolerance / 2,
    );
    const report = await run;
    expect(predict).toHaveBeenCalledTimes(3);
    expect(predict.mock.calls[0]![0].map((f) => f.seq)).toEqual(
      file.attempts[0]!.clips[0]!.inputSeq,
    );
    expect(report.models[0]).toMatchObject({
      correct: 1,
      wrong: 1,
      missed: 1,
      extra: 1,
      compared: 3,
      reproduced: 3,
      timing: { count: 3, median: 1.5 },
    });
    expect(report.models[0]!.bySign[1]!.predictions.hello).toBe(1);
    expect(report.pairs[0]).toMatchObject({ matched: 3, improvements: [8], regressions: [3] });
    expect(JSON.stringify(report)).not.toMatch(/xyz|timeUs|inputSeq/);
  });

  it("excludes an incomplete first clip without promoting an intact extra", async () => {
    const signed = attempt(4, "no", 2);
    const { run, predict } = replay([
      { ...signed, truncated: true, frames: signed.frames.slice(1) },
      attempt(5, "yes", 0),
    ]);
    const report = await run;
    expect(predict).toHaveBeenCalledTimes(1);
    expect(report.signs).toBe(2);
    expect(report.attempts[0]).toMatchObject({ excluded: true, number: 4 });
    expect(report.attempts[0]!.clips[0]!.exclusion).toMatch(/Incomplete/);
    expect(report.models[0]).toMatchObject({
      correct: 0,
      wrong: 0,
      missed: 1,
      compared: 1,
      reproduced: 1,
    });
    expect(report.pairs[0]?.matched).toBe(1);
  });

  it("keeps captured activations separate when the first control clip is incomplete", async () => {
    const movement = attempt(12, "movement", 2);
    const report = await replay([
      { ...movement, frames: movement.frames.slice(1), truncated: true },
    ]).run;
    expect(report.incomplete).toBe(1);
    expect(report.models[0]).toMatchObject({
      movement: 1,
      idle: 0,
      captured: { movement: 2, idle: 0 },
    });
    expect(report.pairs[0]?.matched).toBe(0);
  });

  it("checks unpresented decisions for parity without turning a miss into a score", async () => {
    const source = attempt(9, "no");
    const { run } = replay([
      { ...source, clips: [{ ...source.clips[0]!, status: "unpresented" }] },
    ]);
    expect((await run).models[0]).toMatchObject({
      missed: 1,
      extra: 0,
      compared: 1,
      reproduced: 1,
    });
  });

  it("distinguishes missing originals, changed scores and changed labels", async () => {
    const { run } = replay(
      [attempt(1, "hello")],
      ["desktop-tcn", "desktop-lstm"],
      scoreTolerance * 2,
    );
    const report = await run;
    expect(report.unavailable).toEqual(["desktop-dense"]);
    expect(report.models[0]).toMatchObject({ compared: 1, reproduced: 0 });
    expect(report.models[1]).toMatchObject({ compared: 0, captured: null });
    const source = attempt(2, "hello");
    const altered = source.clips.map((c) => ({
      ...c,
      predictions: c.predictions.map((p) => ({ ...p, label: "yes" as const })),
    }));
    const changed = await replay([{ ...source, clips: altered }]).run;
    expect(changed.models[0]).toMatchObject({
      correct: 1,
      compared: 1,
      reproduced: 0,
      captured: { correct: 0 },
    });
  });

  it("preserves every sign and both kinds of control in a complete session", async () => {
    const all = planTest(() => 0.37).map((cue, i) =>
      attempt(i + 1, cue, cue === "movement" ? 2 : 1),
    );
    const report = await replay(all).run;
    expect(report).toMatchObject({ signs: 50, idle: 5, movement: 5, missing: 0 });
    expect(report.models[0]).toMatchObject({
      correct: 10,
      wrong: 40,
      idle: 5,
      movement: 10,
      extra: 0,
      captured: { idle: 5, movement: 10 },
    });
    expect(report.bySign.map((g) => g.total)).toEqual([10, 10, 10, 10, 10]);
    expect(report.pairs[0]!.matched).toBe(50);
  });
});
