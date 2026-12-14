import type { TimingEvent } from "./timing";

export interface Sample {
  readonly at: number;
  readonly event: TimingEvent;
}

export interface LongTask {
  readonly start: number;
  readonly duration: number;
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("benchmark.timeline.invalid");
}

function duration(start: number, end: number) {
  check(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start);
  return end - start;
}

export function distribution(samples: number[]) {
  const sorted = samples.sort((a, b) => a - b);
  const count = sorted.length;
  const middle = Math.floor(count / 2);
  const median =
    count === 0 ? null : count % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {
    count,
    median,
    p95: sorted[Math.ceil(count * 0.95) - 1] ?? null,
    max: sorted.at(-1) ?? null,
  };
}

type Outcome =
  | "processed"
  | "captureFailed"
  | "replaced"
  | "rejected"
  | "classificationDrop"
  | "workerFailed"
  | "canceled";

interface Frame {
  readonly callback: number;
  readonly mediaUs: number;
  captured?: number;
  sent?: number;
  landmark?: number;
  outcome?: Outcome;
}

interface Gesture {
  readonly finalized: number;
  readonly detectedEnd: number;
  request?: number;
  reply?: number;
  commit?: number;
  presented?: number | null;
}

// Derive all durations after draining. Never serialize samples or caller-supplied objects.
export function measurements(
  samples: readonly Sample[],
  tasks: readonly LongTask[] | null,
  until: number,
) {
  const frames = new Map<number, Frame>();
  const requests = new Map<number, Gesture>();
  const counts: Record<Outcome, number> = {
    processed: 0,
    captureFailed: 0,
    replaced: 0,
    rejected: 0,
    classificationDrop: 0,
    workerFailed: 0,
    canceled: 0,
  };
  const ms = {
    capture: [] as number[],
    queue: [] as number[],
    landmark: [] as number[],
    worker: [] as number[],
    detector: [] as number[],
    gap: [] as number[],
    inference: [] as number[],
    replyToCommit: [] as number[],
    commitToPresentation: [] as number[],
    finalizationToPresentation: [] as number[],
    detectedEndToPresentation: [] as number[],
    settling: [] as number[],
  };
  const gaps: { from: number; to: number }[] = [];
  let last = 0,
    permissionStart: number | undefined,
    permission: number | null = null;
  let ready: number | undefined;
  let previous: Frame | undefined, anchor: Frame | undefined, processed: Frame | undefined;
  let firstPresented: number | undefined,
    prevPresented: number | undefined,
    missing: number | null = 0;
  let unusable = 0,
    invalid = 0,
    late = 0,
    failed = false,
    stopped = false;
  let recent: Gesture | undefined,
    finalized = 0;

  function complete(frame: Frame, outcome: Outcome) {
    check(frame.outcome === undefined);
    frame.outcome = outcome;
    counts[outcome]++;
  }

  for (const { at, event } of samples) {
    duration(last, at);
    last = at;
    if (event.kind === "late") {
      late++;
      continue;
    }
    if (event.kind === "stop") {
      stopped = true;
      continue;
    }
    if (event.kind === "failure") {
      failed = true;
      continue;
    }
    check((!stopped && !failed) || event.kind === "canceled" || event.kind === "unpresented");
    if (event.kind === "permissionStart") {
      check(permissionStart === undefined && ready === undefined);
      permissionStart = at;
    } else if (event.kind === "permissionEnd") {
      check(permissionStart !== undefined && permission === null && ready === undefined);
      permission = duration(permissionStart, at);
    } else if (event.kind === "ready") {
      check(ready === undefined && (permissionStart === undefined || permission !== null));
      ready = at;
    } else if (event.kind === "callback") {
      check(ready !== undefined && at <= until && event.seq === frames.size);
      const { mediaMs, presented } = event;
      // Match the landmark worker's integer microsecond clock at the gap boundary.
      const mediaUs = Math.round(mediaMs * 1000);
      check(mediaMs >= 0 && Number.isSafeInteger(mediaUs));
      duration(previous?.mediaUs ?? 0, mediaUs);
      if (presented === undefined) missing = null;
      else {
        check(Number.isSafeInteger(presented) && presented >= 0);
        firstPresented ??= presented;
        if (prevPresented !== undefined) {
          check(presented > prevPresented);
          if (missing !== null) missing += presented - prevPresented - 1;
        }
      }
      prevPresented = presented;
      previous = { callback: at, mediaUs };
      anchor ??= previous;
      frames.set(event.seq, previous);
    } else if (event.kind === "finalized") {
      const end = frames.get(event.endSeq);
      check(
        anchor &&
          end?.outcome === "processed" &&
          frames.get(event.seq)?.outcome === "processed" &&
          event.endSeq <= event.seq,
      );
      // Only the source time difference crosses clocks. Worker dates never enter this calculation.
      const detectedEnd = anchor.callback + duration(anchor.mediaUs, end.mediaUs) / 1000;
      ms.settling.push(duration(detectedEnd, at));
      recent = { finalized: at, detectedEnd };
      finalized++;
    } else if ("requestId" in event) {
      const id = event.requestId;
      const gesture = requests.get(id);
      if (event.kind === "request") {
        check(
          Number.isSafeInteger(id) && id >= 0 && !gesture && recent && recent.request === undefined,
        );
        recent.request = at;
        requests.set(id, recent);
      } else if (event.kind === "reply") {
        check(gesture?.request !== undefined && gesture.reply === undefined);
        ms.inference.push(duration(gesture.request, at));
        gesture.reply = at;
      } else if (event.kind === "commit") {
        check(gesture?.reply !== undefined && gesture.commit === undefined);
        ms.replyToCommit.push(duration(gesture.reply, at));
        gesture.commit = at;
      } else {
        check(
          (event.kind === "present" || event.kind === "unpresented") &&
            gesture?.commit !== undefined &&
            gesture.presented === undefined,
        );
        if (event.kind === "unpresented") {
          gesture.presented = null;
          continue;
        }
        ms.commitToPresentation.push(duration(gesture.commit, at));
        ms.finalizationToPresentation.push(duration(gesture.finalized, at));
        ms.detectedEndToPresentation.push(duration(gesture.detectedEnd, at));
        gesture.presented = at;
      }
    } else if ("seq" in event) {
      const frame = frames.get(event.seq);
      check(frame && frame.outcome === undefined);
      switch (event.kind) {
        case "captured":
          check(frame.captured === undefined);
          ms.capture.push(duration(frame.callback, at));
          frame.captured = at;
          break;
        case "dispatch":
          check(frame.captured !== undefined && frame.sent === undefined);
          ms.queue.push(duration(frame.captured, at));
          frame.sent = at;
          break;
        case "landmark":
          check(frame.sent !== undefined && frame.landmark === undefined);
          ms.landmark.push(duration(frame.sent, at));
          ms.worker.push(duration(0, event.processingMs));
          frame.landmark = at;
          break;
        case "detector": {
          check(frame.landmark !== undefined && (!event.usable || event.valid));
          ms.detector.push(duration(frame.landmark, at));
          if (!event.valid) invalid++;
          if (!event.usable) unusable++;
          if (processed) {
            const gap = duration(processed.mediaUs, frame.mediaUs) / 1000;
            ms.gap.push(gap);
            if (gap > 100) gaps.push({ from: processed.callback, to: frame.callback });
          }
          processed = frame;
          complete(frame, "processed");
          break;
        }
        case "captureFailed":
          check(frame.captured === undefined);
          complete(frame, event.kind);
          break;
        case "replaced":
        case "rejected":
          check(frame.captured !== undefined && frame.sent === undefined);
          complete(frame, event.kind);
          break;
        case "classificationDrop":
          check(
            frame.captured !== undefined &&
              (frame.sent === undefined || frame.landmark !== undefined),
          );
          complete(frame, event.kind);
          break;
        case "canceled":
          complete(frame, event.kind);
          break;
        default:
          throw new Error("benchmark.timeline.invalid");
      }
    } else throw new Error("benchmark.timeline.invalid");
  }
  check(ready !== undefined);
  const steady = duration(ready, until);
  for (const frame of frames.values()) {
    if (frame.outcome === undefined) {
      check(stopped || failed);
      complete(frame, failed && frame.sent !== undefined ? "workerFailed" : "canceled");
    }
  }
  const source =
    missing === null || firstPresented === undefined || prevPresented === undefined
      ? null
      : prevPresented - firstPresented + 1;
  check(source === null || source === frames.size + (missing ?? 0));
  check(Object.values(counts).reduce((a, b) => a + b, 0) === frames.size);
  const long = tasks?.filter((task) => {
    duration(0, task.start);
    duration(0, task.duration);
    return task.duration >= 50 && task.start < until && task.start + task.duration > ready;
  });
  const overlaps = long
    ? gaps.filter((g) => long.some((t) => t.start < g.to && t.start + t.duration > g.from)).length
    : null;
  return {
    frames: {
      ...counts,
      source,
      callbacks: frames.size,
      missingCallbacks: frames.size ? missing : null,
      unusable,
      invalid,
      largeGaps: gaps.length,
      processedFps: steady > 0 ? (1000 * counts.processed) / steady : null,
      lossPercent: source === null ? null : (100 * (source - counts.processed)) / source,
    },
    gestures: {
      finalized,
      requested: requests.size,
      replied: ms.inference.length,
      presented: ms.detectedEndToPresentation.length,
      late,
    },
    longTasks: { supported: tasks !== null, overlappingGaps: overlaps },
    timingMs: {
      startup: ready,
      permission,
      steady,
      capture: distribution(ms.capture),
      queue: distribution(ms.queue),
      landmark: distribution(ms.landmark),
      worker: distribution(ms.worker),
      detector: distribution(ms.detector),
      gap: distribution(ms.gap),
      inference: distribution(ms.inference),
      replyToCommit: distribution(ms.replyToCommit),
      commitToPresentation: distribution(ms.commitToPresentation),
      finalizationToPresentation: distribution(ms.finalizationToPresentation),
      detectedEndToPresentation: distribution(ms.detectedEndToPresentation),
      settling: distribution(ms.settling),
      longTask: long ? distribution(long.map((t) => t.duration)) : null,
    },
  };
}
