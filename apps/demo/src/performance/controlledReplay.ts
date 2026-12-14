import config from "../../resources/candidate-event-detector-v1.json";
import { scoreLive } from "../inference/candidateDecision";
import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../inference/candidateInferenceProtocol";
import { LandmarkWorkerClient } from "../landmarks/LandmarkWorkerClient";
import {
  LANDMARK_WORKER_PROTOCOL_VERSION,
  absentBodyAnchors,
  absentHandSlots,
  type HandSlots,
  type LandmarkWorkerOutputMessage,
} from "../landmarks/protocol";
import { LiveRecognitionSession } from "../live/liveRecognitionSession";
import type { VerifiedModelBundle } from "../modelBundle/modelBundleSession";
import { scoreReplay, type ReplaySession, type ReplayDecision } from "./replayScoring";

const bundle = {
  id: "synthetic-replay",
  version: "1",
  manifest: {
    components: {
      segmenter_sha256: "sha256:0443badf68d34347a00096682cf049b6f49b5253c12e47bf61b068a597aa162d",
      quality_policy_sha256: config.quality_policy_sha256,
    },
  },
  bytesByRole: { segmenter: new Blob([JSON.stringify(config)]) },
} as unknown as VerifiedModelBundle;
const protocolVersion = LANDMARK_WORKER_PROTOCOL_VERSION;
const inference = {
  protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  bundle: { id: bundle.id, version: bundle.version },
  backend: "wasm" as const,
};
// The 300 ms pulse starts settling at 400 ms with the live detector.
const stallPhases = { onset: 50, motion: 200, settling: 400 };
const HELD_HAND_RESTART_MS = 500;
const durations = [50, 100, 150, 250] as const;
type Scenario =
  | { kind: "normal" | "occluded" | "dropped" | "held-hand" }
  | { kind: "slow-classification"; ms?: 380 | 520 }
  | { kind: "jitter"; seed: number }
  | { kind: "gap"; ms: 100 | 101 }
  | { kind: "stall"; phase: keyof typeof stallPhases; ms: (typeof durations)[number] };

function handAt(ms: number, second: number, occluded: boolean): HandSlots {
  const empty = absentHandSlots();
  const first = ms < second;
  const active = first ? ms : ms - second;
  if ((first && active > (second === 700 ? 300 : 700)) || (!first && (occluded || active > 250)))
    return empty;
  // Keep the hand visible at x=0.6, then reverse on the same frame that
  // finalizes the first motion. Both the unloaded and delayed runs use this path.
  const x =
    second === HELD_HAND_RESTART_MS
      ? first
        ? 0.3 + Math.min(active, 300) / 1000
        : 0.6 - (active + 50) / 1000
      : (first ? 0.1 : 0.8) + ((first ? 1 : -1) * Math.min(active, 300)) / 1000;
  const points = Array.from({ length: 21 }, (_, index) => ({
    x,
    y: index / 100,
    z: 0,
    presence: null,
    visibility: null,
  }));
  return [
    {
      ...empty[0],
      present: true,
      detectorIndex: 0,
      trackingId: "hand_0",
      handedness: "left",
      handednessConfidence: 1,
      imageLandmarks: points,
      worldLandmarks: points,
    },
    empty[1],
  ];
}

// Fixed source clock. Only completion order and service delays are simulated.
// The live client still owns replacement, source timestamps and pending frame dispatch.
async function simulate(scenario: Scenario, second: number, sourceTimesUs: number[]) {
  const decisions: ReplayDecision[] = [];
  const counts = {
    dropped: 0,
    replaced: 0,
    captureDuringClassification: 0,
    replyDuringClassification: 0,
    processed: 0,
  };
  let now = 0,
    seed = scenario.kind === "jitter" ? scenario.seed : 0;
  const tasks: { at: number; run: () => void }[] = [];
  function later(ms: number, run: () => void) {
    tasks.push({ at: now + ms, run });
  }
  const replies = new Set<number>();
  const boundaries = new Map<number, { startUs: number; endUs: number }>();
  let endUs = -1;
  let emit: (event: LandmarkWorkerOutputMessage) => void = () => undefined;
  let failure = false;
  let retry = false;
  const live = new LiveRecognitionSession({
    bundle,
    nowMs: () => now,
    taskBuffers: { handModelBuffer: new ArrayBuffer(0), poseModelBuffer: new ArrayBuffer(0) },
    timing: {
      draining: false,
      record(event) {
        if (event.kind === "landmark") replies.add(event.seq);
        if (event.kind === "classificationDrop") {
          if (replies.has(event.seq)) counts.replyDuringClassification++;
          else counts.captureDuringClassification++;
        }
        if (event.kind === "replaced") counts.replaced++;
        if (event.kind === "detector") counts.processed++;
        if (event.kind === "finalized") endUs = sourceTimesUs[event.endSeq]!;
      },
    },
    onState({ phase, stableResult, failureCode }) {
      if (failureCode === "live.recognition.slow") retry = true;
      if (phase === "failed") failure = true;
      if (phase !== "result" || !stableResult) return;
      const { requestId: id, decision } = stableResult;
      const bounds = boundaries.get(id);
      if (!bounds) return;
      boundaries.delete(id);
      decisions.push({
        id,
        ...bounds,
        label: decision.kind === "target" ? decision.label : decision.kind,
      });
    },
    createLandmarkClient: (onEvent, timing) =>
      new LandmarkWorkerClient(
        {
          onMessage(listener) {
            emit = listener;
            return () => {
              emit = () => undefined;
            };
          },
          onError: () => () => undefined,
          terminate() {},
          post(message) {
            if (message.type === "initialize")
              return emit({ type: "ready", protocolVersion, failureCount: 0, startupMs: 0 });
            if (message.type === "stop") {
              queueMicrotask(() => emit({ type: "stopped", protocolVersion, failureCount: 0 }));
              return;
            }
            const { frameId, relativeTimestampUs, taskTimestampMs } = message;
            const ms = relativeTimestampUs / 1000;
            // One pending frame is dispatched immediately before A starts classifying.
            let processingMs = second === 700 && ms === 450 ? 65 : 5;
            if (scenario.kind === "stall" && ms === stallPhases[scenario.phase])
              processingMs += scenario.ms;
            if (scenario.kind === "jitter") {
              seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
              processingMs += seed % 85;
            }
            later(processingMs, () => {
              message.frame.close();
              emit({
                type: "frame",
                protocolVersion,
                frameId,
                relativeTimestampUs,
                taskTimestampMs,
                hands: handAt(ms, second, scenario.kind === "occluded"),
                bodyAnchors: absentBodyAnchors(),
                processingMs,
                valid: true,
                invalidReason: null,
                failureCode: null,
                failureCount: 0,
              });
            });
          },
        },
        onEvent,
        timing,
      ),
    createInferenceClient: (onEvent) => ({
      initialize: () => {
        onEvent({ type: "ready", ...inference, startupMs: 0 });
        return Promise.resolve();
      },
      close() {},
      classify(id, { frames }) {
        // Stand-in probabilities depend on the hand position, never the annotations.
        // Use the live label order, rejection and publication paths.
        const x = frames[0]!.hands[0].imageLandmarks![0]!.x;
        const scored = scoreLive(x < 0.5 ? [1, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 1, 0], 6)!;
        boundaries.set(id, { startUs: endUs - frames.at(-1)!.relativeTimestampUs, endUs });
        const delay =
          scenario.kind === "slow-classification" && id === 0 ? (scenario.ms ?? 380) : 2;
        later(delay, () =>
          onEvent({
            type: "result",
            ...inference,
            ...scored,
            requestId: id,
            timings: { preprocessingMs: 0, inferenceMs: delay, decisionMs: 0, totalMs: delay },
          }),
        );
      },
    }),
  });
  try {
    await live.initialize();
    sourceTimesUs.forEach((us, seq) => {
      if (
        (scenario.kind === "dropped" && [3, 4, 5].includes(seq)) ||
        (scenario.kind === "gap" && seq === 4)
      ) {
        counts.dropped++;
        return;
      }
      later(us / 1000, () => live.submitFrame({ close() {} } as ImageBitmap, us / 1000, seq));
    });
    while (tasks.length) {
      tasks.sort((a, b) => a.at - b.at);
      const task = tasks.shift()!;
      now = task.at;
      task.run();
    }
    if (failure || Object.values(counts).reduce((sum, n) => sum + n, 0) !== sourceTimesUs.length)
      throw new Error("replay.frame_accounting");
    return { counts, retry, trial: { sourceTimesUs, decisions } };
  } finally {
    await live.close();
  }
}

export async function controlledReplay(scenario: Scenario) {
  const second =
    scenario.kind === "stall" ? 1000 : scenario.kind === "held-hand" ? HELD_HAND_RESTART_MS : 700;
  const session: ReplaySession = {
    sourceStartUs: 0,
    durationUs: 2_000_000,
    intervals: [
      { label: "hello", startUs: 0, endUs: 300_000 },
      { label: "yes", startUs: second * 1000, endUs: (second + 250) * 1000 },
      { label: "inactive", startUs: 1_500_000, endUs: 2_000_000 },
    ],
  };
  const times = Array.from({ length: 40 }, (_, i) => i * 50_000);
  if (scenario.kind === "gap" && scenario.ms === 101) times[5] = 251_000;
  const baseline = await simulate({ kind: "normal" }, second, times);
  const result = await simulate(scenario, second, times);
  return {
    scenario,
    counts: result.counts,
    retry: result.retry,
    reference: scoreReplay(session, baseline.trial),
    score: scoreReplay(session, result.trial, baseline.trial),
  };
}

export async function replaySuite() {
  const cases: Scenario[] = [
    { kind: "normal" },
    { kind: "jitter", seed: 37 },
    { kind: "occluded" },
    { kind: "dropped" },
    { kind: "slow-classification" },
    { kind: "gap", ms: 100 },
    { kind: "gap", ms: 101 },
  ];
  for (const phase of Object.keys(stallPhases) as (keyof typeof stallPhases)[]) {
    for (const ms of durations) cases.push({ kind: "stall", phase, ms });
  }
  return {
    workload: "synthetic-post-landmark",
    runs: await Promise.all(cases.map(controlledReplay)),
  };
}
