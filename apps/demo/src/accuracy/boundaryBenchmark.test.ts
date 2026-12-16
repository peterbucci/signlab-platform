import { describe, expect, it, vi } from "vitest";

import type { ReplayFrame } from "../inference/desktopPreprocessing";
import type { ReplayInference } from "../inference/replayInference";
import type { ReviewAttempt, ReviewFrame } from "./attemptReview";
import { benchmarkBoundaries } from "./boundaryBenchmark";
import { recipes } from "./boundaryDetector";
import { diagnosticExport } from "./diagnosticExport";
import { parseDiagnostics } from "./diagnosticImport";
import { gestures, type Cue } from "./guidedTest";

vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  installedModels: ["desktop-dense", "desktop-tcn", "desktop-lstm"],
}));

const ids = ["desktop-dense", "desktop-tcn", "desktop-lstm"] as const;
const signal = new AbortController().signal;

// An independent fixture. Motion on samples 1-10, then six quiet samples,
// then five cooldown samples. First recorded sample is a fresh baseline.
function attempt(
  number: number,
  cue: Cue = "hello",
  status: "presented" | "unpresented" = "presented",
): ReviewAttempt {
  const offset = number * 100;
  const sign = cue !== "idle" && cue !== "movement";
  const frames = Array.from({ length: 30 }, (_, i): ReviewFrame => {
    const state =
      !sign || i === 0 || i >= 21
        ? "inactive"
        : i < 3
          ? "arming"
          : i <= 10
            ? "recording"
            : i < 16
              ? "finalizing"
              : "cooldown";
    return {
      seq: offset + i,
      timeUs: (offset + i) * 33000,
      gapUs: i ? 33000 : null,
      xyz: new Float32Array(63).fill(sign ? Math.min(10, i) * 0.01 : 0),
      motion: null,
      state,
      retained: sign && i >= 3 && i <= 16,
      cooldown: sign && i >= 17 && i <= 21,
      markers: ["private-frame-marker"],
    };
  });
  return {
    number,
    cue,
    first: offset + 2,
    last: offset + 28,
    frames,
    truncated: false,
    issues: ["private-note"],
    clips: sign
      ? [
          {
            first: offset + 3,
            last: offset + 16,
            finalized: offset + 16,
            count: 14,
            status,
            inPrompt: true,
            predictions: ids.map((modelId) => ({
              modelId,
              score: 0.75,
              label: "no",
              reason: "accepted_target",
            })),
          },
        ]
      : [],
  };
}

function session() {
  return parseDiagnostics(
    diagnosticExport(
      [...gestures, "idle", "movement"].map((cue, i) => attempt(i + 1, cue as Cue)),
      ids,
    ),
  );
}

function engine(score = 0.75) {
  return {
    predict: vi.fn((frames: readonly ReplayFrame[]) =>
      Promise.resolve(
        ids.map((modelId) => ({
          modelId,
          label:
            frames.length === 17 && frames[0]!.seq === 100 ? ("hello" as const) : ("no" as const),
          score,
          inferenceMs: 87,
        })),
      ),
    ),
    dispose: vi.fn(),
  } satisfies ReplayInference;
}

describe("offline boundary comparison", () => {
  it("verifies live decisions before comparing and nominates only a matched gain", async () => {
    const input = session();
    const original = structuredClone(input);
    const inference = engine(0.750001);
    const report = await benchmarkBoundaries(input, inference, signal);
    expect(report.parity).toMatchObject({
      passed: true,
      checkedClips: 5,
      checkedPredictions: 15,
      eligible: 7,
    });
    expect(report.captureHashesVerified).toBe(true);
    expect(report.results).toHaveLength(recipes.length);
    expect(report.decision.selected).toBe("pre-roll-3");
    expect(report.results.find((r) => r.shortlisted)?.metrics.models[0]?.overall).toMatchObject({
      matched: 5,
      gains: 1,
      regressions: 0,
    });
    expect(report.cache.hits).toBeGreaterThan(0);
    expect(report.cache.uniqueInputs).toBe(inference.predict.mock.calls.length);
    expect(JSON.stringify(report)).not.toMatch(
      /private-|xyz|inputSeq|timeUs|inferenceMs|predictions"|attempts"|markers"/,
    );
    expect(input).toEqual(original);
    expect(await benchmarkBoundaries(input, engine(), signal)).toEqual(report);
  });

  it("keeps legacy model provenance unknown and rejects missing or changed current hashes", async () => {
    const raw = diagnosticExport([attempt(1)], ids);
    const models = raw.models.map(({ modelId, name }) => ({ modelId, name }));
    const legacy = parseDiagnostics({ ...raw, format: "signlab-guided-diagnostics/1", models });
    const report = await benchmarkBoundaries(legacy, engine(), signal);
    expect(report.captureHashesVerified).toBe(false);
    expect(report.parity.passed).toBe(true);
    expect(report.decision.selected).toBe("live"); // missing signs and controls
    expect(() => parseDiagnostics({ ...raw, models })).toThrow(/hash/);
    raw.models[0]!.sha256 = "sha256:wrong";
    expect(() => parseDiagnostics(raw)).toThrow(/hash/);
    await expect(benchmarkBoundaries(raw, engine(), signal)).rejects.toThrow(/models/);
    await expect(
      benchmarkBoundaries(diagnosticExport([attempt(1)], ids.slice(0, 2)), engine(), signal),
    ).rejects.toThrow(/models/);
  });

  it("refuses to run variants for a changed score, missing event or different frame states", async () => {
    for (const kind of ["score", "event", "state", "label"]) {
      const raw = attempt(1);
      const modified = kind === "event" ? { ...raw, clips: [] } : raw;
      const data = diagnosticExport([modified], ids);
      if (kind === "state") data.attempts[0]!.frames[4]!.state = "inactive";
      if (kind === "label") {
        data.attempts[0]!.clips[0]!.predictions[0]!.label = "yes";
        data.attempts[0]!.outcomes[0]!.label = "yes";
      }
      const report = await benchmarkBoundaries(
        parseDiagnostics(data),
        engine(kind === "score" ? 0.749 : 0.75),
        signal,
      );
      expect(report.parity).toMatchObject({ passed: false, mismatches: 1 });
      expect(report.results).toHaveLength(1);
      expect(report.decision.selected).toBe("live");
    }
  });

  it("excludes invisible results and truncated windows without substituting another guess", async () => {
    const file = diagnosticExport(
      [attempt(1, "no", "unpresented"), { ...attempt(2), truncated: true }, attempt(3)],
      ids,
    );
    const report = await benchmarkBoundaries(parseDiagnostics(file), engine(), signal);
    expect(report.parity).toMatchObject({ passed: true, eligible: 1, excluded: 2 });
    expect(report.results[0]!.metrics.models[0]!.overall).toMatchObject({
      matched: 1,
      total: 3,
      exclusions: { visibility_unknown: 1, truncated: 1 },
    });
  });

  it("aborts between recipes and never publishes partial results", async () => {
    const cancel = new AbortController();
    const inference = engine();
    await expect(
      benchmarkBoundaries(session(), inference, cancel.signal, () => cancel.abort()),
    ).rejects.toThrow();
    expect(inference.predict).toHaveBeenCalledTimes(5);
  });
});
