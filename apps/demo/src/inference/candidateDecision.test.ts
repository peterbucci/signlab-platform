import { describe, expect, it } from "vitest";

import { decideCandidate, scoreCandidate, scoreDesktop, scoreLive } from "./candidateDecision";
import policy from "../../resources/popsign-constructed-calibration-policy-v1.json";

describe("live decisions", () => {
  it("preserves the original five-class desktop argmax, including close calls and ties", () => {
    const weak = [0.24, 0.25, 0.2, 0.19, 0.12];
    expect(scoreDesktop(weak)?.decision).toEqual({ kind: "target", label: "no", confidence: 0.25 });
    expect(scoreLive(weak, 5)?.decision.kind).toBe("abstain");
    expect(scoreDesktop([0.2, 0.2, 0.2, 0.2, 0.2])?.decision).toMatchObject({ label: "hello" });
    expect(scoreDesktop([0, 0, 0, 0, 0, 1])).toBeNull();
    expect(scoreDesktop([0, 0, 0, 0, Number.NaN])).toBeNull();
    expect(scoreDesktop([0, 0, 0, 0, 0])).toBeNull();
  });
  it("keeps the model score and rejects weak, tied or closely ranked leaders", () => {
    const weak = scoreLive([0.4, 0.3, 0.1, 0.1, 0.05, 0.05], 6);
    expect(weak?.rankedScores[0]).toEqual({ label: "hello", confidence: 0.4 });
    expect(weak?.decision.kind).toBe("abstain");
    expect(scoreLive([0.5, 0.5, 0, 0, 0], 5)?.reason).toBe("close_scores");
    expect(scoreLive(new Float32Array([0.5, 0.4, 0.1, 0, 0]), 5)?.reason).toBe("accepted_target");
    expect(scoreLive([0.52, 0.48, 0, 0, 0], 5)?.decision.kind).toBe("abstain");
    expect(scoreLive([0.51, 0.29, 0.1, 0, 0.1], 5)?.decision).toEqual({
      kind: "target",
      label: "hello",
      confidence: 0.51,
    });
  });
  it("does not invent a sixth score or silently accept an incompatible output", () => {
    expect(scoreLive([0, 0, 0, 0, 1], 5)?.rankedScores).toHaveLength(5);
    expect(scoreLive([0, 0, 0, 0, 1], 6)).toBeNull();
    expect(scoreLive([0, 0, 0, 0, 0, 1], 5)).toBeNull();
    expect(scoreLive([0, 0, 0, 0, 0, 1], 6)?.decision.kind).toBe("other");
    expect(scoreLive([0, 0, 0, 0, 1.000001], 5)).toBeNull();
  });
});

describe("candidate decision contract", () => {
  it("gives inactivity precedence over malformed policy and probability input", () => {
    expect(decideCandidate(false, "not probabilities", null)).toEqual({ kind: "inactive" });
  });

  it("temperature-scales valid probabilities and chooses the first equal maximum", () => {
    const probabilities = [0.4, 0.4, 0.05, 0.05, 0.05, 0.05];
    const scored = scoreCandidate(probabilities, policy);
    const denominator = 2 * 0.4 ** 20 + 4 * 0.05 ** 20;
    const expected = [0.4 ** 20 / denominator, 0.05 ** 20 / denominator];

    expect(scored).toMatchObject({
      decision: { kind: "target", label: "hello" },
      reason: "accepted_target",
    });
    if (scored === null) throw new Error("expected scored decision");
    expect(scored.rankedScores.map(({ label }) => label)).toEqual([
      "hello",
      "no",
      "please",
      "thank_you",
      "yes",
      "other",
    ]);
    scored.rankedScores.forEach(({ confidence }, index) => {
      expect(confidence / expected[index < 2 ? 0 : 1]!).toBeCloseTo(1, 12);
    });
    expect(decideCandidate(true, probabilities, policy)).toEqual(scored.decision);
    expect(decideCandidate(true, [1.000019, 0, 0, 0, 0, 0], policy)).toMatchObject({
      kind: "target",
    });
  });

  it("keeps the selected other class distinct from target and abstain", () => {
    const probabilities = new Float32Array([0.01, 0.01, 0.01, 0.01, 0.01, 0.95]);
    const scored = scoreCandidate(probabilities, policy);

    expect(scored).toMatchObject({
      decision: { kind: "other", label: "other" },
      reason: "accepted_other",
    });
    expect(decideCandidate(true, probabilities, policy)).toEqual(scored?.decision);
  });

  it("abstains on malformed active probability vectors", () => {
    const malformed: unknown[] = [
      "not probabilities",
      [0.2, 0.2],
      [0.2, 0.2, 0.2, 0.2, 0.2, Number.NaN],
      [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
    ];

    expect(malformed.map((value) => scoreCandidate(value, policy))).toEqual(
      malformed.map(() => null),
    );
    expect(malformed.map((value) => decideCandidate(true, value, policy))).toEqual(
      malformed.map(() => ({ kind: "abstain" })),
    );
  });

  it("rejects policy variants instead of silently changing runtime behavior", () => {
    const variants = [
      { format: "signlab-decision-policy/2" },
      { class_map: { ...policy.class_map, "0": "yes" } },
      { identities: { ...policy.identities, model_sha256: "sha256:changed" } },
      { unexpected: true },
      { decision_precedence: new Array(4) },
      {
        temperature: {
          method: "softmax_log_probability_scalar_temperature/1",
          temperature_milli: 51,
        },
      },
      {
        abstention: {
          inclusive: true,
          objective: "maximize_target_coverage_zero_observed_accepted_errors/1",
          threshold_percent: 1,
        },
      },
    ].map((change) => ({ ...policy, ...change }));

    expect(variants.map((variant) => decideCandidate(true, [1, 0, 0, 0, 0, 0], variant))).toEqual(
      variants.map(() => ({ kind: "abstain" })),
    );
  });
});
