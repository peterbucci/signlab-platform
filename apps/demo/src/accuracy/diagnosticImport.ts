import limits from "../../resources/live-overload-v1.json";
import { exactJson } from "../inference/candidateDecision";
import { isDesktopModel, modelNames, type ModelId } from "../modelBundle/comparisonModels";
import { diagnosticExport, diagnosticOutcomes } from "./diagnosticExport";
import { actionMs, gestures, prepareMs, rounds } from "./guidedTest";

type CurrentExport = ReturnType<typeof diagnosticExport>;
export type DiagnosticExport = Omit<CurrentExport, "models"> & {
  models: { modelId: ModelId; name: string; sha256?: string }[];
};
export type DiagnosticAttempt = DiagnosticExport["attempts"][number];
export type DiagnosticClip = DiagnosticAttempt["clips"][number];
type Frame = DiagnosticAttempt["frames"][number];

const schema = diagnosticExport([], []);
const maxAttempts = rounds * (gestures.length + 1);
// At most 60 fps in each capture phase, including setup and settling after a pause.
const maxSamples = maxAttempts * Math.ceil(((actionMs + 2 * prepareMs) * 60) / 1000);

export class DiagnosticImportError extends Error {}

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new DiagnosticImportError(`Invalid diagnostic ${field}.`);
}

function row(value: unknown) {
  check(typeof value === "object" && value !== null && !Array.isArray(value), "record");
  return value as Record<string, unknown>;
}

function list(value: unknown, max: number): unknown[] {
  check(Array.isArray(value) && value.length <= max, "list");
  return value;
}

function notes(value: unknown): string[] {
  return list(value, 32).map((item) => {
    check(typeof item === "string" && item.length <= 256, "annotation");
    return item;
  });
}

function oneOf<const T extends string>(value: unknown, choices: readonly T[]): value is T {
  return choices.some((choice) => value === choice);
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseFrames(value: unknown, timeline: Map<number, Frame>) {
  const frames: Frame[] = [];
  for (const entry of list(value, maxSamples)) {
    const {
      seq,
      timeUs,
      gapUs,
      xyz,
      motion,
      state,
      retained,
      cooldown,
      reset,
      discarded,
      markers,
    } = row(entry);
    const prev = frames.at(-1);
    check(id(seq) && (!prev || seq > prev.seq), "frame ID");
    check(
      id(timeUs) &&
        (gapUs === null || (id(gapUs) && gapUs > 0 && gapUs <= timeUs)) &&
        (!prev || gapUs === timeUs - prev.timeUs),
      "timestamp or gap",
    );
    check(
      xyz === null ||
        (Array.isArray(xyz) &&
          xyz.length === 63 &&
          xyz.every((n: unknown) => typeof n === "number" && Number.isFinite(Math.fround(n)))),
      "XYZ coordinates",
    );
    check(
      oneOf(state, ["inactive", "arming", "recording", "finalizing", "cooldown"]) &&
        (motion === null ||
          (typeof motion === "number" && Number.isFinite(motion) && motion >= 0)) &&
        typeof retained === "boolean" &&
        typeof cooldown === "boolean" &&
        typeof reset === "boolean" &&
        typeof discarded === "boolean" &&
        (!retained || (xyz !== null && !cooldown && !reset)),
      "frame state",
    );
    const frame: Frame = {
      seq,
      timeUs,
      gapUs,
      xyz,
      motion,
      state,
      retained,
      cooldown,
      reset,
      discarded,
      markers: notes(markers),
    };
    // Preparation and settling can show the very same sample in two review windows.
    const prior = timeline.get(seq);
    check(!prior || exactJson(frame, prior), "shared frame");
    timeline.set(seq, frame);
    check(timeline.size <= maxSamples, "frame count");
    frames.push(frame);
  }
  return frames;
}

function parsePredictions(value: unknown, models: ModelId[]) {
  const seen = new Set<ModelId>();
  return list(value, models.length).map((entry) => {
    const { modelId, label, score, reason } = row(entry);
    check(oneOf(modelId, models) && !seen.has(modelId), "prediction model");
    seen.add(modelId);
    check(
      (oneOf(label, gestures) &&
        typeof score === "number" &&
        score >= 0 &&
        score <= 1 &&
        reason === "accepted_target") ||
        (label === null &&
          score === null &&
          oneOf(reason, [
            "unavailable",
            "below_threshold",
            "close_scores",
            "too_short",
            "multiple_hands",
            "accepted_other",
          ])),
      "prediction",
    );
    return { modelId, label, score, reason };
  });
}

function parseClips(
  value: unknown,
  prompt: Pick<DiagnosticAttempt, "first" | "last" | "frames" | "truncated">,
  models: ModelId[],
) {
  const clips: DiagnosticClip[] = [];
  const { frames } = prompt;
  let cursor = 0;
  for (const entry of list(value, maxSamples)) {
    const clip = row(entry);
    const { first, last, finalized, count, status, inPrompt } = clip;
    check(
      id(first) &&
        id(last) &&
        id(finalized) &&
        first <= last &&
        last <= finalized &&
        first <= (frames.at(-1)?.seq ?? prompt.last) &&
        finalized >= (frames[0]?.seq ?? prompt.first) &&
        first > (clips.at(-1)?.finalized ?? -1) &&
        inPrompt === (prompt.first <= first && first <= prompt.last),
      "clip boundaries",
    );
    check(
      id(count) &&
        count > 0 &&
        count <= limits.maximum_buffered_frames &&
        count <= last - first + 1,
      "clip count",
    );
    check(oneOf(status, ["presented", "unpresented", "not submitted"]), "clip status");
    const predictions = parsePredictions(clip.predictions, models);
    const submitted = status !== "not submitted";
    check(
      submitted ? status !== "presented" || predictions.length > 0 : !predictions.length,
      "clip predictions",
    );

    // Verify the exact selection once, in capture order. Dropped camera frames and
    // a lost hand can leave holes in the sequence even for a complete clip.
    const selected: number[] = [];
    while (cursor < frames.length && frames[cursor]!.seq <= finalized) {
      const frame = frames[cursor++]!;
      if (frame.seq < first) continue;
      check(
        !frame.reset &&
          !frame.discarded &&
          (prompt.truncated || frame.seq === first || (frame.gapUs ?? 0) <= schema.maximumGapUs),
        "clip discontinuity",
      );
      if (frame.retained) {
        check(frame.seq <= last, "clip membership");
        selected.push(frame.seq);
      }
    }
    const complete = selected.length === count;
    check(
      selected.length <= count &&
        (!complete || (selected[0] === first && selected.at(-1) === last)) &&
        (!inPrompt || prompt.truncated || !complete || frames[cursor - 1]?.seq === finalized),
      "clip endpoints",
    );
    const inputSeq = submitted ? selected : null;
    const inputComplete = submitted ? complete : null;
    check(
      exactJson(clip.inputSeq, inputSeq) && clip.inputComplete === inputComplete,
      "clip membership or completeness",
    );
    clips.push({
      first,
      last,
      finalized,
      count,
      status,
      inPrompt,
      inputSeq,
      inputComplete,
      predictions,
    });
  }
  return clips;
}

// Unpresented results remain eligible for inference parity, never for a first score.
export function clipExclusion(clip: DiagnosticClip): string | null {
  if (!clip.inPrompt) return "Started outside the prompt";
  if (clip.status === "not submitted") return "Not submitted for inference";
  if (!clip.inputComplete) return "Incomplete clip";
  if (clip.count < schema.preprocessing.minimum_observed_frames) return "Too few observations";
  return null;
}

// Check the counts against the completed rounds and the final partial round.
// Earlier prompts may have no diagnostic data when review started at a pause.
function validateSession({ session, attempts }: DiagnosticExport) {
  if (session === undefined) return true;
  if (
    !session ||
    typeof session !== "object" ||
    Object.keys(session).length !== gestures.length + 2
  )
    return false;
  const cues = [...gestures, "idle", "movement"] as const;
  if (
    !cues.every(
      (cue) =>
        Number.isSafeInteger(session[cue]) &&
        session[cue] >= attempts.filter((a) => a.cue === cue).length,
    )
  )
    return false;
  const size = cues.reduce((total, cue) => total + session[cue], 0);
  const width = gestures.length + 1;
  const completed = Math.floor(size / width);
  return (
    size === Math.max(...attempts.map((a) => a.number)) &&
    size <= rounds * width &&
    session.idle === Math.ceil(completed / 2) &&
    session.movement === Math.floor(completed / 2) &&
    gestures.every((g) => session[g] === completed || session[g] === completed + 1)
  );
}

export function parseDiagnostics(value: unknown): DiagnosticExport {
  const { session, ...data } = row(value);
  const legacy = data.format === "signlab-guided-diagnostics/1";
  check(
    exactJson(
      { ...data, models: [], attempts: [] },
      legacy ? { ...schema, format: data.format } : schema,
    ),
    "format, coordinates, detector or preprocessing plan",
  );
  const models = list(data.models, Object.keys(modelNames).length).map((item) => {
    const { modelId } = row(item);
    check(isDesktopModel(modelId), "model");
    return modelId;
  });
  const header: DiagnosticExport = diagnosticExport([], models);
  // Older files can demonstrate prediction parity, but cannot attest to capture hashes.
  if (legacy) {
    header.format = "signlab-guided-diagnostics/1";
    header.models = header.models.map(({ modelId, name }) => ({ modelId, name }));
  }
  check(
    models.length &&
      new Set(models).size === models.length &&
      exactJson(data.models, header.models),
    "model list or checkpoint hash",
  );
  const timeline = new Map<number, Frame>();
  const ids = new Set<number>();
  const attempts = list(data.attempts, maxAttempts).map((entry): DiagnosticAttempt => {
    const attempt = row(entry);
    const { number, first, last, cue, truncated } = attempt;
    check(id(number) && number > 0 && number <= maxAttempts, "attempt ID");
    if (ids.has(number)) throw new DiagnosticImportError("Duplicate attempt ID.");
    ids.add(number);
    // A prompt can open and close without a single camera callback.
    check(
      id(first) && typeof last === "number" && Number.isSafeInteger(last) && last >= first - 1,
      "prompt boundaries",
    );
    check(
      oneOf(cue, [...gestures, "idle", "movement"]) && typeof truncated === "boolean",
      "prompt",
    );
    const frames = parseFrames(attempt.frames, timeline);
    const clips = parseClips(attempt.clips, { first, last, frames, truncated }, models);
    const outcomes = diagnosticOutcomes(cue, clips, models);
    check(exactJson(attempt.outcomes, outcomes), "first scores");
    return {
      number,
      first,
      last,
      cue,
      frames,
      clips,
      outcomes,
      truncated,
      issues: notes(attempt.issues),
    };
  });
  check(attempts.length, "attempt list");
  let previousEnd = -1;
  for (const attempt of [...attempts].sort((a, b) => a.number - b.number)) {
    check(attempt.first > previousEnd, "overlapping prompts");
    previousEnd = attempt.last;
  }
  let previousUs = -1;
  for (const frame of [...timeline.values()].sort((a, b) => a.seq - b.seq)) {
    check(frame.timeUs > previousUs, "session timestamps");
    previousUs = frame.timeUs;
  }
  const result: DiagnosticExport = { ...header, attempts };
  if (session !== undefined) {
    result.session = session as DiagnosticExport["session"];
    check(validateSession(result), "session counts");
  }
  return result;
}
