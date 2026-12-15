import { describe, expect, it } from "vitest";

import type { ReviewAttempt } from "./attemptReview";
import { saveReview, type ScoredReview } from "./boundaryReview";
import { matchesReview, reviewIdentity } from "./reviewIdentity";

const models = ["desktop-dense", "desktop-tcn", "desktop-lstm"] as const;
const attempt: ReviewAttempt = {
  number: 7,
  cue: "yes",
  first: 30,
  last: 39,
  truncated: false,
  frames: Array.from({ length: 10 }, (_, i) => ({
    seq: 30 + i,
    timeUs: i * 33000,
    gapUs: i ? 33000 : null,
    xyz: new Float32Array(63).fill(i / 10),
    motion: 0,
    state: "inactive",
    retained: false,
    cooldown: false,
    markers: [],
  })),
  clips: [],
  issues: [],
};

const identity = reviewIdentity(attempt, models);
const review: ScoredReview = {
  identity,
  bounds: { start: 0, end: 9 },
  predictions: models.map((modelId) => ({ modelId, label: "yes", score: 0.8, inferenceMs: 4 })),
  count: 10,
  blinded: true,
};

describe("paired review identity", () => {
  it("binds only the original capture, even when a session repeats its attempt numbers", () => {
    expect(matchesReview(attempt, review, models)).toBe(true);
    expect(matchesReview({ ...attempt }, review, models)).toBe(false);
    expect(matchesReview(structuredClone(attempt), review, models)).toBe(false);
    const replacement = reviewIdentity({ ...attempt, frames: [...attempt.frames] }, models);
    expect(
      matchesReview(
        attempt,
        {
          ...review,
          identity: { ...identity, observations: replacement.observations },
        },
        models,
      ),
    ).toBe(false);
    const serialized = JSON.stringify(identity);
    expect(serialized).not.toMatch(/"(xyz|frames|source|observations|timeUs)"/);
    const copied = JSON.parse(serialized) as typeof identity;
    expect(matchesReview(attempt, { ...review, identity: copied }, models)).toBe(false);
  });

  it.each([
    ["attempt number", { number: 8 }],
    ["bundle version", { version: "2" }],
    ["weights", { models: identity.models.map((m) => ({ ...m, sha256: "wrong digest" })) }],
    ["model order", { models: [...identity.models].reverse() }],
    ["preprocessing", { preprocessing: { ...identity.preprocessing, sequence_length: 29 } }],
    ["labels", { labels: [...identity.labels].reverse() }],
    ["decision rules", { decisionPolicy: "other" }],
  ] as const)("rejects a changed %s", (_, change) => {
    const altered = Object.assign({}, identity, change);
    expect(matchesReview(attempt, { ...review, identity: altered }, models)).toBe(false);
  });

  it("rejects missing, duplicate or reordered predictions and duplicate expected IDs", () => {
    const p = [...review.predictions];
    for (const predictions of [p.slice(1), [p[0]!, p[0]!, p[2]!], [...p].reverse()]) {
      expect(matchesReview(attempt, { ...review, predictions }, models)).toBe(false);
    }
    const duplicate = [models[0], models[0], models[2]];
    expect(
      matchesReview(
        attempt,
        {
          ...review,
          identity: reviewIdentity(attempt, duplicate),
          predictions: [p[0]!, p[0]!, p[2]!],
        },
        duplicate,
      ),
    ).toBe(false);
  });

  it.each([
    { score: NaN },
    { score: -0.01 },
    { score: 1.01 },
    { inferenceMs: -1 },
    { inferenceMs: Infinity },
  ])("rejects malformed model output %j", (change) => {
    const predictions = review.predictions.map((p) => ({ ...p, ...change }));
    expect(matchesReview(attempt, { ...review, predictions }, models)).toBe(false);
  });

  it("keeps the first blind score across edits and prevents reblinding after disclosure", () => {
    const original = saveReview(undefined, review);
    const edit = { ...review, blinded: false };
    expect(saveReview(original, edit)).toEqual({ first: review, latest: edit });
    expect(saveReview({}, review).first).toBeUndefined();
    expect(saveReview(undefined, edit).first).toBeUndefined();
  });
});
