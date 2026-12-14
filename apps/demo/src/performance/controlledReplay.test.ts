// @vitest-environment node
import { describe, expect, it } from "vitest";
import { controlledReplay, replaySuite } from "./controlledReplay";

describe("deterministic live-session replay", () => {
  it("reproduces the missed second sign while the first is classifying", async () => {
    const { counts, score, reference } = await controlledReplay({ kind: "slow-classification" });
    expect(reference).toMatchObject({ correct: 2, misses: 0 });
    expect(counts).toEqual({
      dropped: 0,
      replaced: 0,
      captureDuringClassification: 7,
      replyDuringClassification: 1,
      processed: 32,
    });
    expect(score).toMatchObject({
      correct: 1,
      misses: 1,
      duplicates: 0,
      wrongLabel: 0,
      paired: { agreement: 0.5, misses: 1, extraTargets: 0 },
    });
    expect(score.perPrompt.find((row) => row.label === "yes")).toMatchObject({
      misses: 1,
      correct: 0,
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
    // A late rearm at onset can overlap too little of the sign to qualify as a match.
    const unmatched = runs.filter((run) => run.score.falseActivations > 0);
    expect(unmatched.map((run) => run.scenario)).toEqual([
      { kind: "stall", phase: "onset", ms: 150 },
    ]);
    const stalls = runs.filter((run) => run.scenario.kind === "stall");
    expect(stalls).toHaveLength(12);
    for (const { scenario, counts } of stalls) {
      if (scenario.kind === "stall") expect(counts.replaced).toBe(scenario.ms / 50 - 1);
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
    expect(over.score.perPrompt.find((row) => row.label === "hello")?.misses).toBe(1);
  });
});
