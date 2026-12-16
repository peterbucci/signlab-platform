import { inspectMedia } from "./media";
import {
  checkReview,
  draft,
  permissionIssue,
  resume,
  ReviewError,
  sourceId,
  type Permission,
  type Session,
} from "./session";
import type { CaptureResult } from "./capture";

export type FolderPicker = (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle>;
export const picker = () =>
  (window as Window & { showDirectoryPicker?: FolderPicker }).showDirectoryPicker;

export function downloadPrivate(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveTiming(folder: FileSystemDirectoryHandle, session: Session) {
  const name = sourceId(session.media.file) + ".review.private.json";
  const file = await folder.getFileHandle(name, { create: true });
  if ((await file.getFile()).size !== 0) throw new ReviewError("A review already exists.");
  const writer = await file.createWritable();
  try {
    await writer.write(JSON.stringify(draft(session)) + "\n");
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

export async function finishTake(
  take: CaptureResult,
  permission: Permission,
  signal: AbortSignal,
  progress: (n: number) => void,
): Promise<Session> {
  const media = await inspectMedia(take.file, signal, progress);
  if (!media.recorded || media.frames !== take.timestampsUs.length)
    throw new ReviewError("The file and camera timeline differ. Keep the recording separate.");
  return {
    media: { ...media, sourceStartUs: take.timestampsUs[0]!, timestampsUs: take.timestampsUs },
    capturedAt: take.capturedAt,
    permission,
    intervals: [],
  };
}

export async function openSession(
  files: File[],
  permission: Permission,
  capturedAt: string,
  start: string,
  signal: AbortSignal,
  progress: (n: number) => void,
): Promise<Session> {
  const video = files.find((f) => f.name.endsWith(".y4m"));
  const review = files.find((f) => f.name.endsWith(".json"));
  if (review && !video)
    throw new ReviewError(
      "Select the Y4M video together with its review JSON. For guided test diagnostics, use Re-evaluate Saved Attempts with local models.",
    );
  if (!video || files.length !== (review ? 2 : 1))
    throw new ReviewError("Choose one Y4M and, optionally, its matching review JSON together.");
  sourceId(video);
  if (review) {
    if (review.size > 4 * 1024 * 1024) throw new ReviewError("Review files must be at most 4 MiB.");
    let data: unknown;
    try {
      data = JSON.parse(await review.text()) as unknown;
    } catch {
      throw new ReviewError("Could not read the review file.");
    }
    signal.throwIfAborted();
    checkReview(data, video, permission);
    const media = await inspectMedia(video, signal, progress);
    return resume(data, media, permission);
  }
  const issue = permissionIssue(permission, capturedAt);
  if (issue)
    throw new ReviewError(
      issue + " For a saved session select its review JSON and video together.",
    );
  const sourceStartUs = Number(start);
  if (!/^\d+$/.test(start) || !Number.isSafeInteger(sourceStartUs + 300_000_000))
    throw new ReviewError("Enter a valid source time in whole microseconds.");
  const media = await inspectMedia(video, signal, progress);
  if (media.recorded)
    throw new ReviewError(
      "Select this SignLab video and its matching review JSON together to preserve the original camera timing.",
    );
  return { media: { ...media, sourceStartUs }, capturedAt, permission, intervals: [] };
}
