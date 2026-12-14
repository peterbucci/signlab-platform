// @vitest-environment node
import { describe, expect, it } from "vitest";
import { controlledReplay, replaySuite } from "./controlledReplay";

describe("deterministic live-session replay", () => {
  it("accepts a second sign on the settling deadline without withdrawing the hand", async () => {
    const { score, retry } = await controlledReplay({ kind: "held-hand" });
    expect(retry).toBe(false);
    expect(score).toMatchObject({
      correct: 2,
      aligned: 2,
      misses: 0,
      duplicates: 0,
      falseActivations: 0,
    });
  });

  it("retains both signs and their boundaries while the first decision is delayed", async () => {
    const { counts, score, reference, retry } = await controlledReplay({
      kind: "slow-classification",
    });
    expect(retry).toBe(false);
    expect(reference).toMatchObject({ correct: 2, misses: 0 });
    expect(counts).toEqual({
      dropped: 0,
      replaced: 0,
      captureDuringClassification: 0,
      replyDuringClassification: 0,
      processed: 40,
    });
    expect(score).toMatchObject({
      correct: 2,
      misses: 0,
      duplicates: 0,
      wrongLabel: 0,
      paired: { agreement: 1, misses: 0, extraTargets: 0, maxStartDriftUs: 0, maxEndDriftUs: 0 },
    });
    expect(score.perPrompt.find((row) => row.label === "yes")).toMatchObject({
      misses: 0,
      correct: 1,
    });
  });

  it("withholds an expired first sign, requests a retry and recovers on the second sign", async () => {
    const { score, retry } = await controlledReplay({ kind: "slow-classification", ms: 520 });
    expect(retry).toBe(true);
    expect(score).toMatchObject({ correct: 1, misses: 1, duplicates: 0, falseActivations: 0 });
    expect(score.perPrompt.find((row) => row.label === "yes")).toMatchObject({
      misses: 0,
      correct: 1,
      maxStartDriftUs: 0,
      maxEndDriftUs: 0,
    });
  });

  it("compares every delay to identical unloaded input and distinguishes loss from invisibility", async () => {
    const { runs } = await replaySuite();
    expect(runs).toHaveLength(19);
    for (const { reference, score } of runs) {
      expect(reference).toMatchObject({ correct: 2, misses: 0, coverage: { complete: true } });
      expect(score).toMatchObject({
        wrongLabel: 0,
        duplicates: 0,
        presentation: { count: 0 },
      });
    }
    // Gaps that interrupt arming must not turn the tail of the sign into a new prediction.
    expect(runs.filter((run) => run.score.falseActivations > 0)).toEqual([]);
    const stalls = runs.filter((run) => run.scenario.kind === "stall");
    expect(stalls).toHaveLength(12);
    for (const { scenario, counts, retry, score } of stalls) {
      if (scenario.kind !== "stall") continue;
      expect(counts.replaced).toBe(scenario.ms / 50 - 1);
      expect(retry).toBe(scenario.ms > 100);
      expect(score.misses).toBe(scenario.ms > 100 ? 1 : 0);
      expect(score.perPrompt.find((row) => row.label === "yes")?.correct).toBe(1);
    }
    const occluded = runs.find((r) => r.scenario.kind === "occluded")!;
    expect(occluded.counts.processed).toBe(40);
    expect(occluded.score.misses).toBe(1);
    expect(runs.find((r) => r.scenario.kind === "dropped")).toMatchObject({
      counts: { dropped: 3 },
      score: { misses: 1 },
    });
    const jitter = runs.find((r) => r.scenario.kind === "jitter");
    expect(jitter?.counts.replaced).toBeGreaterThan(0);
    expect(await controlledReplay({ kind: "jitter", seed: 37 })).toEqual(jitter);
  });

  it("retains motion at 100 ms and interrupts it at 101 ms since the last usable frame", async () => {
    const exact = await controlledReplay({ kind: "gap", ms: 100 });
    const over = await controlledReplay({ kind: "gap", ms: 101 });
    expect(exact.score).toMatchObject({ correct: 2, misses: 0, paired: { agreement: 1 } });
    expect(over.score).toMatchObject({ correct: 1, misses: 1 });
    expect(over.retry).toBe(true);
    expect(over.score.perPrompt.find((row) => row.label === "hello")?.misses).toBe(1);
  });
});
