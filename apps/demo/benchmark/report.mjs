import { check } from "../browser/checks.mjs";
import { WINDOW_MS } from "../src/performance/measurements.ts";

// Do not serialize arbitrary fields, text or arrays supplied by the page. Explicitly
// project the numeric aggregates so adding diagnostics cannot leak per-frame data.
function metrics(source, keys) {
  return Object.fromEntries(
    keys.split(" ").map((key) => {
      const value = source[key];
      check(value === null || (Number.isFinite(value) && value >= 0), "benchmark.metric.invalid");
      return [key, value];
    }),
  );
}

const frameKeys = [
  "capture",
  "queue",
  "landmark",
  "worker",
  "hand",
  "pose",
  "normalization",
  "tracking",
  "transport",
  "detector",
  "gap",
];
const gestureKeys = [
  "inference",
  "replyToCommit",
  "commitToPresentation",
  "finalizationToPresentation",
  "detectedEndToPresentation",
  "settling",
];

function distributions(timingMs, keys) {
  const durations = {};
  for (const key of keys) {
    const summary = metrics(timingMs[key], "count median p95 max");
    const { count, median, p95, max } = summary;
    check(
      Number.isSafeInteger(count) &&
        (count === 0
          ? median === null && p95 === null && max === null
          : median !== null && p95 !== null && max !== null && median <= p95 && p95 <= max),
      "benchmark.distribution.invalid",
    );
    durations[key] = summary;
  }
  return durations;
}

const windowCounts = ["callbacks", "processed", "replaced", "largeGaps"];

function aggregateWindows(windows, frames, durations) {
  check(
    Array.isArray(windows) && windows.length === Math.ceil(durations.steady / WINDOW_MS),
    "benchmark.windows.invalid",
  );
  const summaries = windows.map((window, index) => {
    const { startMs, durationMs } = metrics(window, "startMs durationMs");
    const counts = metrics(window.frames, "callbacks processed replaced largeGaps processedFps");
    check(
      startMs === index * WINDOW_MS &&
        durationMs === Math.min(WINDOW_MS, durations.steady - startMs) &&
        windowCounts.every((key) => Number.isSafeInteger(counts[key])) &&
        counts.processed + counts.replaced <= counts.callbacks &&
        counts.largeGaps <= counts.processed &&
        counts.processedFps === (1000 * counts.processed) / durationMs,
      "benchmark.window.invalid",
    );
    const timingMs = distributions(window.timingMs, frameKeys);
    check(
      timingMs.detector.count === counts.processed &&
        timingMs.worker.count === timingMs.transport.count &&
        timingMs.worker.count === timingMs.landmark.count &&
        timingMs.hand.count <= timingMs.worker.count &&
        ["pose", "normalization", "tracking"].every(
          (key) => timingMs[key].count === timingMs.hand.count,
        ),
      "benchmark.window.samples",
    );
    return { startMs, durationMs, frames: counts, timingMs };
  });
  for (const key of windowCounts) {
    check(
      summaries.reduce((sum, w) => sum + w.frames[key], 0) === frames[key],
      "benchmark.window.total",
    );
  }
  for (const key of frameKeys) {
    check(
      summaries.reduce((sum, w) => sum + w.timingMs[key].count, 0) === durations[key].count,
      "benchmark.window.samples",
    );
  }
  return summaries;
}

export function aggregatePass({ frames, gestures, longTasks, timingMs, windows }) {
  check(typeof longTasks.supported === "boolean", "benchmark.longTasks.invalid");
  const durations = {
    ...metrics(timingMs, "startup permission steady"),
    ...distributions(timingMs, [...frameKeys, ...gestureKeys]),
    longTask: longTasks.supported ? distributions(timingMs, ["longTask"]).longTask : null,
  };
  check(
    frames.processed > 0 &&
      durations.steady > 0 &&
      durations.startup !== null &&
      (durations.permission === null || durations.permission <= durations.startup),
    "benchmark.pass.empty",
  );
  return {
    windows: aggregateWindows(windows, frames, durations),
    frames: metrics(
      frames,
      "processed captureFailed replaced rejected classificationDrop workerFailed canceled source callbacks missingCallbacks unusable invalid largeGaps processedFps lossPercent",
    ),
    gestures: metrics(gestures, "finalized requested replied presented late"),
    longTasks: { supported: longTasks.supported, ...metrics(longTasks, "overlappingGaps") },
    timingMs: durations,
  };
}
