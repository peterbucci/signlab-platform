import { describe, expect, it } from "vitest";
import { annotatedPass } from "./annotatedPass";

const session = {
  sourceStartUs: 1_000_000,
  durationUs: 200_000,
  intervals: [{ startUs: 1_000_000, endUs: 1_150_000, label: "yes" as const }],
};
describe("annotated source clock", () => {
  it("uses the next native 30 Hz boundary and admits paint during the final sample", () => {
    const capture = annotatedPass({
      ...session,
      durationUs: 166_667,
      sourceFrameRate: 30,
      intervals: [{ startUs: 1_000_000, endUs: 1_066_667, label: "yes" }],
    });
    [0, 33_333, 66_667, 100_000, 133_333].forEach((us, seq) =>
      capture.observe({ kind: "callback", seq, mediaMs: us / 1000 }, 700 + us / 1000),
    );
    capture.candidate(1, 0, 33_333);
    capture.commit(1, "yes");
    capture.observe({ kind: "present", requestId: 1 }, 760);
    expect(capture.score()).toMatchObject({
      sourceFrameRate: 30,
      coverage: { complete: true },
      correct: 1,
      maxEndDriftUs: 0,
      presentation: { count: 1, p95SignedUs: -6667 },
    });
  });
  it("uses media boundaries, ignores uncommitted results and measures from the labeled end", () => {
    const capture = annotatedPass(session);
    [0, 50, 100, 150].forEach((mediaMs, seq) =>
      capture.observe({ kind: "callback", seq, mediaMs }, 700 + mediaMs),
    );
    capture.candidate(1, 0, 100_000);
    capture.candidate(2, 0, 100_000);
    capture.commit(2, "yes");
    capture.observe({ kind: "present", requestId: 2 }, 970);
    const result = capture.score();
    expect(result).toMatchObject({
      correct: 1,
      duplicates: 0,
      maxEndDriftUs: 0,
      presentation: { count: 1, p95SignedUs: 120000 },
    });
    expect(JSON.stringify(result)).not.toMatch(/sourceTimesUs|decisions|startUs|sourceStartUs/);
  });
  it("rejects a clipped origin and detects a loop", () => {
    const clipped = annotatedPass(session);
    clipped.observe({ kind: "callback", seq: 0, mediaMs: 50 }, 300);
    expect(() => clipped.score()).toThrow("origin");
    const loop = annotatedPass(session);
    [0, 50, 0].forEach((mediaMs, seq) =>
      loop.observe({ kind: "callback", seq, mediaMs }, 300 + seq * 50),
    );
    expect(() => loop.score()).toThrow("invalid_input");
  });
});
