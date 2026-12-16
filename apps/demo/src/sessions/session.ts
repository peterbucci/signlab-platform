import { gestures, type Gesture } from "../accuracy/guidedTest";

export const purposes = {
  pilot: "Development pilot",
  tuning: "Detector tuning",
  confirmation: "Fresh detector confirmation",
  tracker: "Tracker comparison",
  profiles: "Optional tracking profiles",
  evaluation: "Sealed evaluation",
} as const;

export interface Permission {
  signer: string;
  reference: string;
  expiresAt: string;
  use: keyof typeof purposes;
}

export interface SessionMedia {
  file: File;
  headerBytes: number;
  frames: number;
  fps: 20 | 30;
  recorded: boolean;
  sha256: string;
  sourceStartUs: number;
  timestampsUs: readonly number[] | null;
}

const scenarios = ["fast", "slow", "close", "lost_hands", "idle", "pause", "unrelated"] as const;
export type Scenario = (typeof scenarios)[number];

export interface Interval {
  first: number;
  last: number;
  label: Gesture | "inactive" | "other";
  scenarios: Scenario[];
  reviewed: boolean;
  truncated: boolean;
}

export interface Session {
  media: SessionMedia;
  capturedAt: string;
  permission: Permission;
  intervals: Interval[];
}

export const validId = (s: string) => /^[a-z0-9_-]{1,96}$/.test(s);
export const utcSeconds = (d: Date) => d.toISOString().slice(0, 19) + "Z";
export class ReviewError extends Error {}

function validDate(s: string) {
  const d = new Date(s);
  return Number.isFinite(d.getTime()) && utcSeconds(d) === s;
}

export function permissionIssue(p: Permission, capturedAt: string, now = Date.now()) {
  if (!Object.hasOwn(purposes, p.use)) return "Select the permitted use.";
  if (!validId(p.signer) || !validId(p.reference))
    return "Use short IDs with lowercase letters, numbers, underscores or hyphens.";
  if (!validDate(capturedAt) || Date.parse(capturedAt) > now)
    return "Enter the original recording time in UTC.";
  if (!validDate(p.expiresAt) || Date.parse(p.expiresAt) <= now)
    return "Choose a future retention deadline.";
  if (Date.parse(p.expiresAt) - Date.parse(capturedAt) > 730 * 86_400_000)
    return "Retention must end within 730 days of recording.";
  return null;
}

// The editor displays an inclusive last frame. The replay contract uses an exclusive end.
// Use the measured clock for captured frames, including any gaps. A container timestamp
// is only a fallback for external constant-rate video and the boundary after its last frame.
export function frameUs(media: SessionMedia, index: number): number {
  const { timestampsUs, frames, fps, sourceStartUs } = media;
  if (timestampsUs && index === frames)
    return (
      timestampsUs[frames - 1]! +
      Math.round((frames * 1e6) / fps) -
      Math.round(((frames - 1) * 1e6) / fps)
    );
  return timestampsUs?.[index] ?? sourceStartUs + Math.round((index * 1e6) / fps);
}

export function validateInterval(
  row: Interval,
  others: readonly Interval[],
  frames: number,
): string | null {
  const { first, last, label, scenarios: tags, reviewed, truncated } = row;
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    last >= frames ||
    first > last
  )
    return "Set the start and end inside the video, in order.";
  if (others.some((r) => r.first <= last && r.last >= first))
    return "This range overlaps another interval.";
  if (typeof reviewed !== "boolean" || typeof truncated !== "boolean" || (truncated && reviewed))
    return "A cut-off interval must stay unreviewed.";
  if (
    ![...gestures, "inactive", "other"].includes(label) ||
    !Array.isArray(tags) ||
    new Set(tags).size !== tags.length ||
    tags.some((t) => !scenarios.includes(t))
  )
    return "Choose a valid label and distinct scenarios.";
  if (tags.includes("fast") && tags.includes("slow")) return "Choose either fast or slow.";
  for (const tag of tags) {
    if ((tag === "idle" || tag === "pause") && label !== "inactive")
      return "Use Inactive for idle time and pauses.";
    if (tag === "unrelated" && label !== "other") return "Use Other for unrelated motion.";
    if (
      (tag === "fast" || tag === "slow" || tag === "close") &&
      (label === "inactive" || label === "other")
    )
      return "Speed and spacing apply to signs only.";
  }
  return null;
}

export function clockStats(media: SessionMedia) {
  const { frames, fps, timestampsUs: t, sourceStartUs: start } = media;
  let irregular = 0,
    driftUs = 0;
  const period = 1e6 / fps;
  if (t)
    for (let i = 1; i < frames; i++) {
      const delta = t[i]! - t[i - 1]!;
      if (Math.abs(delta - period) > period / 2) irregular++;
      driftUs = Math.max(driftUs, Math.abs(t[i]! - start - Math.round(i * period)));
    }
  return { irregular, driftUs };
}

function validClock(media: SessionMedia) {
  const { timestampsUs: t, sourceStartUs: start, frames, fps } = media;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(start + Math.round((frames * 1e6) / fps))
  )
    return false;
  if (!t) return true;
  return (
    t.length === frames &&
    t[0] === start &&
    t.every((n, i) => Number.isSafeInteger(n) && (!i || n > t[i - 1]!)) &&
    Number.isSafeInteger(frameUs(media, frames))
  );
}

export function exportIssue(session: Session) {
  const { media, permission, capturedAt, intervals } = session;
  const approval = permissionIssue(permission, capturedAt);
  if (approval) return approval;
  if (!validClock(media)) return "Check the original source clock.";
  if (media.fps !== 30)
    return "Historical 20 FPS video is for review only. Keep it separate from 30 FPS sessions.";
  if (media.recorded && !media.timestampsUs)
    return "Reopen this video with its original timing review file.";
  const { irregular, driftUs } = clockStats(media);
  if (irregular || driftUs > 1e6 / media.fps || (media.timestampsUs && media.frames < 2))
    return "Uneven camera timing. Keep this as a draft and record another take for timed replay.";
  if (!intervals.length) return "Add at least one reviewed interval.";
  let end = -1;
  for (const row of intervals) {
    const problem = validateInterval(row, [], media.frames);
    if (problem) return problem;
    if (row.first <= end) return "Check interval order and overlap.";
    if (!row.reviewed || row.truncated)
      return "Resolve draft and cut-off intervals before exporting.";
    end = row.last;
  }
  return null;
}

export function sourceId(file: File) {
  const id = file.name.slice(0, -4);
  if (!validId(id) || file.name !== id + ".y4m")
    throw new ReviewError(
      "Use a private filename such as take-01.y4m with lowercase letters, numbers, underscores or hyphens.",
    );
  return id;
}

// Only these private files contain the measured clock. Never infer a sign from a cue,
// or carry a user's affirmative review/approval checkbox into a new visit.
export function draft(session: Session) {
  const { media, permission, capturedAt, intervals } = session;
  return {
    format: "signlab-session-review/1",
    source: sourceId(media.file),
    sha256: media.sha256,
    frames: media.frames,
    fps: media.fps,
    capturedAt,
    permission,
    sourceStartUs: media.sourceStartUs,
    timestampsUs: media.timestampsUs,
    intervals,
  };
}

function invalid(): never {
  throw new ReviewError("Invalid review file. Check the original recording and saved review.");
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}

// Reject a different use, expired permission or wrong source before reading any video.
export function checkReview(value: unknown, file: File, permission: Permission) {
  const d = object(value);
  if (d.format === "signlab-guided-diagnostics/1" || d.format === "signlab-guided-diagnostics/2")
    throw new ReviewError(
      "Use Re-evaluate Saved Attempts with local models for guided test diagnostics. Choose the video’s review JSON here.",
    );
  if (d.format !== "signlab-session-review/1")
    throw new ReviewError(
      "Choose the JSON from Download review. Score summaries and evaluation manifests cannot reopen a video.",
    );
  if (d.source !== sourceId(file))
    throw new ReviewError(
      "This review does not match the selected video. Choose the original pair.",
    );
  const saved = object(d.permission);
  if (
    saved.signer !== permission.signer ||
    saved.use !== permission.use ||
    saved.reference !== permission.reference ||
    saved.expiresAt !== permission.expiresAt
  )
    throw new ReviewError(
      "The signer, approval, permitted use or expiry differs from the saved review.",
    );
  const { capturedAt } = d;
  if (typeof capturedAt !== "string") return invalid();
  const issue = permissionIssue(permission, capturedAt);
  if (issue) throw new ReviewError(issue);
  return { d, capturedAt };
}

export function resume(value: unknown, media: SessionMedia, permission: Permission): Session {
  const { d, capturedAt } = checkReview(value, media.file, permission);
  if (d.sha256 !== media.sha256 || d.frames !== media.frames || d.fps !== media.fps)
    throw new ReviewError(
      "This review does not match the selected video. Choose the original pair.",
    );
  const { sourceStartUs, timestampsUs } = d;
  if (
    typeof sourceStartUs !== "number" ||
    (media.recorded ? !Array.isArray(timestampsUs) : timestampsUs !== null) ||
    !Array.isArray(d.intervals) ||
    d.intervals.length > media.frames
  )
    return invalid();
  const original = { ...media, sourceStartUs, timestampsUs: timestampsUs as number[] | null };
  if (!validClock(original)) return invalid();
  const intervals: Interval[] = [];
  for (const item of d.intervals as unknown[]) {
    const row = object(item);
    const entry = {
      first: row.first,
      last: row.last,
      label: row.label,
      scenarios: row.scenarios,
      reviewed: row.reviewed,
      truncated: row.truncated,
    } as Interval;
    if (validateInterval(entry, [], media.frames) || entry.first <= (intervals.at(-1)?.last ?? -1))
      return invalid();
    intervals.push(entry);
  }
  return { media: original, permission, capturedAt, intervals };
}

export function manifest(session: Session, confirmed: boolean, version: string) {
  if (!confirmed || !validId(version))
    throw new ReviewError("Confirm playback review and permissions.");
  const issue = exportIssue(session);
  if (issue) throw new ReviewError(issue);
  const { media, permission: p, intervals, capturedAt } = session;
  const id = sourceId(media.file);
  // The replay checker requires a fixed-rate duration. Align the exclusive terminal edge
  // to that exact duration; preserve all other markers on the original source clock.
  const durationUs = Math.round((media.frames * 1e6) / media.fps);
  return {
    format: "signlab-sessions/1",
    version,
    sessions: [
      {
        id,
        source: id,
        signer: p.signer,
        split: p.use === "evaluation" ? "evaluation" : "development",
        video: media.file.name,
        sha256: media.sha256,
        sourceStartUs: media.sourceStartUs,
        durationUs,
        orientation: "not_mirrored",
        timelineReviewed: true,
        approval: {
          reference: p.reference,
          capturedAt,
          expiresAt: p.expiresAt,
          withdrawn: false,
          rawRetention: true,
          derivedFeatures: true,
          modelEvaluation: true,
        },
        intervals: intervals.map((row) => {
          const startUs = frameUs(media, row.first);
          const endUs =
            row.last + 1 === media.frames
              ? media.sourceStartUs + durationUs
              : frameUs(media, row.last + 1);
          if (endUs > media.sourceStartUs + durationUs || endUs <= startUs)
            throw new ReviewError("The selected frames exceed the fixed replay clock.");
          return {
            label: row.label,
            startUs,
            endUs,
            scenarios: row.scenarios,
            reviewed: true,
            truncated: false,
          };
        }),
      },
    ],
  };
}
