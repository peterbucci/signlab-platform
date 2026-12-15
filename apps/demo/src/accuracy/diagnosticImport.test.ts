import { describe, expect, it } from "vitest";
import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import { DiagnosticCapture } from "./diagnosticCapture";
import { diagnosticExport } from "./diagnosticExport";
import {
  clipExclusion,
  DiagnosticImportError,
  parseDiagnostics,
  type DiagnosticExport,
} from "./diagnosticImport";
import { GuidedTest, planTest } from "./guidedTest";

const models = ["desktop-dense", "desktop-tcn"] as const;
const clip: ReviewClip = {
  first: 12,
  last: 23,
  finalized: 24,
  count: 10,
  status: "presented",
  inPrompt: true,
  predictions: [
    { modelId: models[0], label: "hello", score: 0.82, reason: "accepted_target" },
    { modelId: models[1], label: "yes", score: 0.47, reason: "accepted_target" },
  ],
};

function frame(seq: number, previous?: number): ReviewFrame {
  const retained = seq >= clip.first && seq <= clip.last && seq !== 13;
  return {
    seq,
    timeUs: seq * 33000,
    gapUs: previous === undefined ? null : (seq - previous) * 33000,
    xyz: retained ? new Float32Array(63).fill(seq / 100) : null,
    motion: retained ? 0.01 : null,
    state: retained ? "recording" : "inactive",
    retained,
    cooldown: false,
    markers: [],
  };
}

const sign: ReviewAttempt = {
  number: 7,
  cue: "hello",
  first: 10,
  last: 20,
  // Missing hand at 13, dropped callback at 14 and a tail past the prompt.
  frames: [9, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24].map((seq, i, all) =>
    frame(seq, all[i - 1]),
  ),
  clips: [clip],
  issues: [],
  truncated: false,
};

function saved(...attempts: ReviewAttempt[]): DiagnosticExport {
  return structuredClone(diagnosticExport(attempts, models));
}

describe("private diagnostic import", () => {
  it("round trips a selected attempt and keeps the original sparse input and prompt ID", () => {
    const file = diagnosticExport([sign], models, 0);
    const parsed = parseDiagnostics(JSON.parse(JSON.stringify(file)));
    expect(parsed).toEqual(file);
    const input = parsed.attempts[0]!.clips[0]!;
    expect(input.inputSeq).toEqual([12, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(clipExclusion(input)).toBeNull();
  });

  it("allows shared context and an empty prompt, but rejects conflicting copies of a frame", () => {
    const next: ReviewAttempt = {
      ...sign,
      number: 8,
      first: 26,
      last: 25,
      cue: "no",
      frames: sign.frames.slice(-4),
      clips: [{ ...clip, inPrompt: false }],
    };
    const file = saved(sign, next);
    const attempt = parseDiagnostics(file).attempts[1]!;
    expect(clipExclusion(attempt.clips[0]!)).toMatch(/outside/);
    expect(attempt.outcomes[0]?.outcome).toBe("missed");
    file.attempts[1]!.frames[0]!.xyz![0] = 0.9;
    expect(() => parseDiagnostics(file)).toThrow(/shared frame/);
  });

  it("retains truncated clip metadata without adding observations", () => {
    const file = saved({ ...sign, truncated: true, frames: sign.frames.slice(3) });
    const attempt = parseDiagnostics(file).attempts[0]!;
    expect(attempt.frames).toHaveLength(10);
    expect(clipExclusion(attempt.clips[0]!)).toMatch(/Incomplete/);
    expect(attempt.outcomes[0]?.label).toBe("hello");
  });

  it("keeps session denominators for a late opt-in, including prompts without callbacks", () => {
    const capture = new DiagnosticCapture(models);
    const test = new GuidedTest(models);
    test.begin(capture);
    for (const cue of planTest(() => 0.25)) {
      test.open(cue);
      test.close();
    }
    const report = test.finish();
    const file = diagnosticExport(capture.attempts.slice(12), models, undefined, report);
    const imported = parseDiagnostics(file);
    expect(imported.attempts).toHaveLength(48);
    expect(imported.session).toEqual({
      hello: 10,
      no: 10,
      please: 10,
      thank_you: 10,
      yes: 10,
      idle: 5,
      movement: 5,
    });
    expect(diagnosticExport(capture.attempts, models, 12, report)).not.toHaveProperty("session");
    expect(() => parseDiagnostics({ ...file, session: { ...file.session, idle: 2 } })).toThrow(
      /session counts/,
    );
  });

  it("distinguishes no submission from a complete result that was never shown", () => {
    const missing = saved({
      ...sign,
      clips: [{ ...clip, status: "not submitted", predictions: [] }],
    });
    const noResult = parseDiagnostics(missing).attempts[0]!.clips[0]!;
    expect(noResult.inputSeq).toBeNull();
    expect(clipExclusion(noResult)).toMatch(/Not submitted/);
    const hidden = saved({ ...sign, clips: [{ ...clip, status: "unpresented" }] });
    const attempt = parseDiagnostics(hidden).attempts[0]!;
    expect(clipExclusion(attempt.clips[0]!)).toBeNull();
    expect(attempt.outcomes[0]!.outcome).toBe("missed");
  });

  it("rejects duplicate identities and reused prompt windows", () => {
    expect(() => parseDiagnostics(saved(sign, sign))).toThrow(/Duplicate/);
    expect(() => parseDiagnostics(saved(sign, { ...sign, number: 8 }))).toThrow(/overlapping/);
  });

  it("rejects unsupported formats, policies and model declarations", () => {
    const file = saved(sign);
    for (const change of [
      { format: "signlab-guided-accuracy/1" },
      { split: "evaluation" },
      { coordinates: "ZYX" },
      { maximumGapUs: file.maximumGapUs + 1 },
      { detection: { ...file.detection, motion_end_thresh: 0 } },
      { preprocessing: undefined },
      { preprocessing: { ...file.preprocessing, reference_landmark: 10 } },
      { preprocessing: { ...file.preprocessing, format: "signlab-desktop-preprocessing/2" } },
      { models: [file.models[0], file.models[0]] },
      { models: [{ modelId: "__proto__" }] },
      { attempts: [] },
    ]) {
      expect(() => parseDiagnostics({ ...file, ...change })).toThrow(DiagnosticImportError);
    }
  });

  it("rejects malformed frames, invalid gaps and a clip crossing a reset", () => {
    for (const change of [
      { seq: 12 },
      { seq: Number.MAX_SAFE_INTEGER + 1 },
      { timeUs: 0 },
      { gapUs: null },
      { xyz: null },
      { xyz: [0, 0, 0] },
      { xyz: Array<number>(63).fill(Number.MAX_VALUE) },
      { retained: false },
      { reset: true },
      { discarded: true },
    ]) {
      const file = saved(sign);
      Object.assign(file.attempts[0]!.frames[3]!, change);
      expect(() => parseDiagnostics(file)).toThrow(DiagnosticImportError);
    }
    const file = saved(sign);
    const frames = file.attempts[0]!.frames;
    for (const f of frames.slice(3)) f.timeUs += 100000;
    frames[3]!.gapUs! += 100000;
    expect(() => parseDiagnostics(file)).toThrow(/discontinuity/);
  });

  it("validates clip order, boundaries, membership, completeness and first scores independently", () => {
    const file = saved(sign);
    const attempt = file.attempts[0]!;
    const input = attempt.clips[0]!;
    for (const change of [
      { first: 11 },
      { last: 24 },
      { count: 9 },
      { finalized: 22 },
      { finalized: 25 },
      { inPrompt: false },
      { inputSeq: [...input.inputSeq!].reverse() },
      { inputSeq: [12, 13, ...input.inputSeq!.slice(2)] },
      { inputComplete: false },
      { predictions: [input.predictions[0], input.predictions[0]] },
      { predictions: [{ ...input.predictions[0], score: 1.5 }] },
    ]) {
      const bad = { ...attempt, clips: [{ ...input, ...change }] };
      expect(() => parseDiagnostics({ ...file, attempts: [bad] })).toThrow(DiagnosticImportError);
    }
    attempt.clips.push(input);
    expect(() => parseDiagnostics(file)).toThrow(/boundaries/);
    attempt.clips.pop();
    attempt.outcomes[0]!.extra++;
    expect(() => parseDiagnostics(file)).toThrow(/first scores/);
  });
});
