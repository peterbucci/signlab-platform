import { describe, expect, it } from "vitest";

import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import { diagnosticExport } from "./diagnosticExport";

const models = ["desktop-dense", "desktop-tcn", "desktop-lstm"] as const;

function frame(seq: number, tracked = true): ReviewFrame {
  return {
    seq,
    timeUs: seq * 33000,
    gapUs: 33000,
    xyz: tracked ? new Float32Array(63).fill(0.5) : null,
    motion: tracked ? 0.005 : null,
    state: "recording",
    cooldown: false,
    retained: tracked,
    markers: tracked ? [] : ["Hand lost"],
  };
}

const clip: ReviewClip = {
  first: 11,
  last: 21,
  finalized: 24,
  count: 10,
  status: "presented",
  inPrompt: true,
  predictions: [
    { modelId: models[0], label: "hello", score: 0.8, reason: "accepted_target" },
    { modelId: models[1], label: "no", score: 0.4, reason: "accepted_target" },
  ],
};
const frames = Array.from({ length: 14 }, (_, i) => frame(11 + i, i !== 1 && i <= 10));
const sign: ReviewAttempt = {
  number: 7,
  cue: "hello",
  first: 8,
  last: 21,
  frames,
  clips: [clip],
  issues: [],
  truncated: false,
};

describe("private diagnostic download", () => {
  it("keeps just the selected prompt with source observations shared by every model", () => {
    const other = { ...sign, cue: "please" as const, frames: [frame(100)] };
    const extra = {
      ...sign,
      sessionId: "private",
      frames: [{ ...frames[0]!, video: "private" }, ...frames.slice(1)],
    };
    const data = diagnosticExport([other, extra], models, 1);
    expect(data.format).toBe("signlab-guided-diagnostics/2");
    expect(data.detection.motion_start_thresh).toBe(0.003);
    expect(data.preprocessing.minimum_observed_frames).toBe(10);
    expect(data.models.map((m) => m.modelId)).toEqual(models);
    expect(data.attempts).toHaveLength(1);
    expect(data.attempts[0]).toMatchObject({
      number: 7,
      cue: "hello",
      first: 8,
      last: 21,
      clips: [{ ...clip, inputSeq: [11, 13, 14, 15, 16, 17, 18, 19, 20, 21], inputComplete: true }],
      outcomes: [
        { modelId: models[0], outcome: "correct", label: "hello", score: 0.8 },
        { modelId: models[1], outcome: "wrong", label: "no", score: 0.4 },
        { modelId: models[2], outcome: "missed", label: null, score: null },
      ],
    });
    expect(data.attempts[0]!.frames[0]?.xyz).toEqual(Array<number>(63).fill(0.5));
    expect(data.attempts[0]!.frames[1]).toMatchObject({
      xyz: null,
      timeUs: 396000,
      gapUs: 33000,
      markers: ["Hand lost"],
    });
    expect(JSON.stringify(data)).not.toMatch(/private|please|sessionId|video/);
    expect(diagnosticExport([other], models, 1).attempts).toEqual([]);
  });

  it("flags incomplete inputs and distinguishes excluded, missed, extra and control results", () => {
    const second: ReviewClip = {
      ...clip,
      predictions: [{ modelId: models[0], label: "no", score: 0.9, reason: "accepted_target" }],
    };
    const data = diagnosticExport(
      [
        {
          ...sign,
          truncated: true,
          frames: frames.slice(1),
          clips: [
            { ...second, inPrompt: false },
            { ...second, status: "unpresented" },
            clip,
            second,
          ],
        },
        { ...sign, cue: "movement", clips: [clip, second] },
        { ...sign, clips: [{ ...clip, status: "not submitted", predictions: [] }] },
      ],
      models,
    );
    const [first, control, missed] = data.attempts;
    expect(first!.truncated).toBe(true);
    expect(first!.clips[0]?.inputComplete).toBe(false);
    expect(first!.outcomes[0]).toMatchObject({ label: "hello", score: 0.8, extra: 1 });
    expect(control!.outcomes[0]).toMatchObject({
      outcome: "false activation",
      falseActivations: 2,
    });
    expect(control!.outcomes[2]?.outcome).toBe("quiet");
    expect(missed!.clips[0]).toMatchObject({ inputComplete: null, inputSeq: null });
    expect(missed!.outcomes[0]?.outcome).toBe("missed");
  });
});
