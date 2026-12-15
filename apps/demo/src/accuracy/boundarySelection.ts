import quality from "../../resources/landmark-quality-policy-1.default.json";
import { liveDesktopPlan, type ReplayFrame } from "../inference/desktopPreprocessing";
import type { ReviewAttempt } from "./attemptReview";

/** Inclusive indexes into one review window. Source frame IDs can skip numbers. */
export interface Bounds {
  readonly start: number;
  readonly end: number;
}

type Selection =
  | { readonly ok: true; readonly count: number; replayFrames(): readonly ReplayFrame[] }
  | { readonly ok: false; readonly reason: string };

const maxGapUs = quality.timestamp_discontinuity_absolute_us;
const minimum = liveDesktopPlan.minimum_observed_frames;

/** A neutral starting range for blind review, independent of detector output. */
export function promptBounds({ frames, first, last }: ReviewAttempt): Bounds {
  let start = -1;
  let end = -1;
  for (const [index, frame] of frames.entries()) {
    if (frame.seq < first || frame.seq > last || !frame.xyz || frame.reset) continue;
    if (start < 0) start = index;
    end = index;
  }
  if (start >= 0) return { start, end };
  return { start: 0, end: Math.max(0, frames.length - 1) };
}

/** Only the first visible clip counts. Never substitute an extra or a partial clip. */
export function automaticBounds({ frames, clips }: ReviewAttempt): Bounds | undefined {
  const clip = clips.find((c) => c.inPrompt && c.status === "presented");
  if (!clip) return;
  const start = frames.findIndex((f) => f.seq === clip.first);
  const end = frames.findIndex((f) => f.seq === clip.last);
  if (start < 0 || end < start || !frames[start]!.retained || !frames[end]!.retained) return;
  let count = 0;
  for (let i = start; i <= end; i++) {
    const frame = frames[i]!;
    if (frame.retained !== !!frame.xyz) return;
    if (frame.retained) count++;
  }
  return count === clip.count ? { start, end } : undefined;
}

export function initialBounds(attempt: ReviewAttempt): Bounds {
  return automaticBounds(attempt) ?? promptBounds(attempt);
}

export function selectInterval(
  { frames, first, last }: ReviewAttempt,
  { start, end }: Bounds,
): Selection {
  if (!frames.length) return { ok: false, reason: "No processed frames in this window." };
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end >= frames.length)
    return { ok: false, reason: "Choose both markers inside the review window." };
  if (start > end) return { ok: false, reason: "The start must come before the end." };

  const selected: number[] = [];
  for (let i = start; i <= end; i++) {
    const { seq, timeUs, xyz, reset, gapUs } = frames[i]!;
    const previous = i > start ? frames[i - 1] : undefined;
    if (
      !Number.isSafeInteger(seq) ||
      seq <= (previous?.seq ?? -1) ||
      !Number.isSafeInteger(timeUs) ||
      timeUs <= (previous?.timeUs ?? -1)
    )
      return { ok: false, reason: "Frame IDs and timestamps must increase." };
    const previousIndex = selected.at(-1);
    if (
      (previous && (timeUs - previous.timeUs > maxGapUs || (gapUs ?? 0) > maxGapUs)) ||
      (previousIndex !== undefined && xyz && timeUs - frames[previousIndex]!.timeUs > maxGapUs)
    )
      return { ok: false, reason: `Tracking gap over ${maxGapUs / 1000} ms at frame ${seq}.` };
    if (reset) return { ok: false, reason: `Exclude the tracking reset at frame ${seq}.` };
    // The live detector skips missing hands. Do the same for brief interior losses,
    // but never silently move a marker to a different observation.
    if (!xyz) {
      if (i === start || i === end)
        return { ok: false, reason: "Place both markers on frames with a visible hand." };
      continue;
    }
    if (xyz.length !== 63 || !xyz.every(Number.isFinite))
      return { ok: false, reason: `Invalid hand coordinates at frame ${seq}.` };
    selected.push(i);
  }
  if (!selected.some((index) => first <= frames[index]!.seq && frames[index]!.seq <= last))
    return { ok: false, reason: "Include a tracked frame from the prompt." };
  if (selected.length < minimum)
    return {
      ok: false,
      reason: `Need at least ${minimum} tracked frames. Found ${selected.length}.`,
    };
  // Keep only indexes while editing. Copy observations for the worker on submit.
  return {
    ok: true,
    count: selected.length,
    replayFrames: () =>
      selected.map((index) => {
        const { seq, timeUs, xyz } = frames[index]!;
        return { seq, timeUs, xyz: Array.from(xyz!) };
      }),
  };
}
