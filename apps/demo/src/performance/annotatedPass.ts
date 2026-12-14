import {
  scoreReplay,
  type ReplayDecision,
  type ReplayTrial,
  type ReplaySession,
} from "./replayScoring";
import type { TimingEvent } from "./timing";

// The benchmark keeps only labels and boundaries in memory, scoped to an explicitly
// enabled annotated pass. Only the aggregate score may leave the page.
export function annotatedPass(session: ReplaySession) {
  const { sourceFrameRate = 20 } = session;
  const sourceTimesUs: number[] = [];
  const candidates = new Map<number, { startUs: number; endUs: number }>();
  const decisions = new Map<number, ReplayDecision>();
  let startMs: number | undefined;
  return {
    candidate(id: number, startUs: number, lastUs: number) {
      if (candidates.has(id)) throw new Error("replay.duplicate_request");
      // Detector timestamps mark frame starts. Compute the next boundary by index
      // because rounding a fixed step at 30 Hz can introduce a one-microsecond error.
      const lastFrame = Math.round((lastUs * sourceFrameRate) / 1_000_000);
      const endUs = Math.round(((lastFrame + 1) * 1_000_000) / sourceFrameRate);
      candidates.set(id, { startUs, endUs: Math.min(endUs, session.durationUs) });
    },
    commit(id: number, label: ReplayDecision["label"]) {
      const bounds = candidates.get(id);
      if (!bounds || decisions.has(id)) throw new Error("replay.invalid_commit");
      decisions.set(id, { id, ...bounds, label });
    },
    observe(event: TimingEvent, at: number) {
      if (event.kind === "callback") {
        startMs ??= at;
        sourceTimesUs.push(Math.round(event.mediaMs * 1000));
      } else if (event.kind === "present") {
        const decision = decisions.get(event.requestId);
        if (!decision || startMs === undefined) throw new Error("replay.invalid_presentation");
        decisions.set(event.requestId, {
          ...decision,
          presentedUs: Math.round((at - startMs) * 1000),
        });
      }
    },
    trial(): ReplayTrial {
      return { sourceTimesUs, decisions: [...decisions.values()] };
    },
    score(reference?: ReplayTrial) {
      if (sourceTimesUs[0] !== 0) throw new Error("replay.invalid_origin");
      return scoreReplay(session, this.trial(), reference);
    },
  };
}
