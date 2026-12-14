import { measurements, type LongTask, type Sample } from "./measurements";
import type { TimingEvent, TimingSink } from "./timing";

type Report = ReturnType<typeof measurements>;

declare global {
  interface Window {
    __signlabBenchmark?: {
      readonly ready: boolean;
      drain(): Promise<void>;
      finish(): Promise<Report>;
    };
  }
}

// This opt-in recorder belongs to one benchmark navigation. Production builds omit it.
// Never retain a frame, landmark, worker payload, DOM element or prediction.
const MAX_SAMPLES = 100_000;
const DRAIN_TIMEOUT_MS = 5_000;

export function createBenchmark(now = () => performance.now()) {
  const samples: Sample[] = [];
  const tasks: LongTask[] = [];
  let ready = false;
  let until: number | undefined;
  let drained = false;
  let stopped = false;
  let finished = false;
  let closing: Promise<void> | undefined;
  let overflow = false;
  let pending = 0;
  let outcomes = 0;
  let failed = false;
  let observer: PerformanceObserver | undefined;

  function observe(entries: PerformanceEntry[]) {
    for (const entry of entries) {
      if (tasks.length >= MAX_SAMPLES) {
        overflow = true;
        return;
      }
      tasks.push({ start: entry.startTime, duration: entry.duration });
    }
  }
  if (
    typeof PerformanceObserver !== "undefined" &&
    PerformanceObserver.supportedEntryTypes.includes("longtask")
  ) {
    observer = new PerformanceObserver((list) => observe(list.getEntries()));
    observer.observe({ type: "longtask" });
  }

  const sink: TimingSink = {
    get draining() {
      return until !== undefined;
    },
    closing(completion) {
      closing = completion;
    },
    record(event: TimingEvent) {
      if (finished) return;
      if (samples.length >= MAX_SAMPLES) {
        overflow = true;
        return;
      }
      samples.push({ event, at: now() });
      switch (event.kind) {
        case "ready":
          ready = true;
          break;
        case "callback":
          pending++;
          break;
        case "detector":
        case "rejected":
        case "replaced":
        case "classificationDrop":
        case "captureFailed":
        case "canceled":
          pending--;
          break;
        case "request":
          outcomes++;
          break;
        case "present":
        case "unpresented":
          outcomes--;
          break;
        case "stop":
          stopped = true;
          if (drained) break;
          // Stopping before drain is an interrupted measurement.
          failed = true;
          break;
        case "failure":
          failed = true;
          break;
      }
    },
  };
  const control = {
    get ready() {
      return ready;
    },
    async drain() {
      if (until !== undefined) throw new Error("benchmark.alreadyFinished");
      until = now();
      try {
        // Freeze intake before waiting. Include decisions from frames already accepted.
        while (!failed && !overflow && (pending > 0 || outcomes > 0)) {
          if (now() - until > DRAIN_TIMEOUT_MS) throw new Error("benchmark.drain.timeout");
          await new Promise((resolve) => setTimeout(resolve, 8));
        }
        if (observer) observe(observer.takeRecords());
        if (overflow) throw new Error("benchmark.sampleLimit");
        if (failed) throw new Error("benchmark.session.interrupted");
        drained = true;
      } finally {
        observer?.disconnect();
      }
    },
    async finish() {
      if (finished) throw new Error("benchmark.alreadyFinished");
      if (!drained || until === undefined) throw new Error("benchmark.drain.required");
      try {
        // Count ignored replies through worker termination, outside the input interval.
        const start = now();
        while (!stopped) {
          if (now() - start > DRAIN_TIMEOUT_MS) throw new Error("benchmark.stop.timeout");
          await new Promise((resolve) => setTimeout(resolve, 8));
        }
        await closing;
        if (failed || overflow) throw new Error("benchmark.session.interrupted");
        return measurements(samples, observer ? tasks : null, until);
      } finally {
        finished = true;
        samples.length = 0;
        tasks.length = 0;
      }
    },
  };
  return { sink, control };
}

function install(): TimingSink {
  const { sink, control } = createBenchmark();
  window.__signlabBenchmark = control;
  return sink;
}

export const benchmarkTiming = import.meta.env.SIGNLAB_BENCHMARK === true ? install() : undefined;
