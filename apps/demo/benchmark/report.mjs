import { check } from "../browser/checks.mjs";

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

const distributionKeys = [
  "capture",
  "queue",
  "landmark",
  "worker",
  "detector",
  "gap",
  "inference",
  "replyToCommit",
  "commitToPresentation",
  "finalizationToPresentation",
  "detectedEndToPresentation",
  "settling",
  "longTask",
];

export function aggregatePass({ frames, gestures, longTasks, timingMs }) {
  check(typeof longTasks.supported === "boolean", "benchmark.longTasks.invalid");
  const durations = metrics(timingMs, "startup permission steady");
  for (const key of distributionKeys) {
    if (key === "longTask" && !longTasks.supported) {
      durations[key] = null;
      continue;
    }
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
  check(
    frames.processed > 0 &&
      durations.steady > 0 &&
      durations.startup !== null &&
      (durations.permission === null || durations.permission <= durations.startup),
    "benchmark.pass.empty",
  );
  return {
    frames: metrics(
      frames,
      "processed captureFailed replaced rejected classificationDrop workerFailed canceled source callbacks missingCallbacks unusable invalid largeGaps processedFps lossPercent",
    ),
    gestures: metrics(gestures, "finalized requested replied presented late"),
    longTasks: { supported: longTasks.supported, ...metrics(longTasks, "overlappingGaps") },
    timingMs: durations,
  };
}
