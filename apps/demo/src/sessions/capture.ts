import { utcSeconds } from "./session";

// The Y4M stream carries one unmirrored image per delivered frame. Its fixed-rate
// header alone cannot certify cadence. Keep every source timestamp for review.
const width = 640;
const height = 480;
const pixels = width * height;
const encoder = new TextEncoder();
const header = encoder.encode("YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420jpeg XSLSESSION=1\n");
const marker = encoder.encode("FRAME\n");

type Processor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => {
  readable: ReadableStream<VideoFrame>;
};

function processor() {
  return (window as Window & { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;
}

export function captureSupported() {
  return (
    window.isSecureContext &&
    typeof processor() === "function" &&
    typeof VideoFrame === "function" &&
    typeof VideoFrame.prototype.copyTo === "function"
  );
}

export type CaptureResult = { file: File; timestampsUs: number[]; capturedAt: string };
export class CaptureError extends Error {}

// WebCodecs can supply RGB for canvas or GPU-backed input. Convert to video-range
// BT.601 with each chroma sample averaged over its full 2 x 2 block.
function rgbaToI420(input: Uint8Array, output: Uint8Array) {
  let u = pixels;
  let v = pixels + pixels / 4;
  for (let row = 0; row < height; row += 2) {
    for (let col = 0; col < width; col += 2) {
      let red = 0,
        green = 0,
        blue = 0;
      for (let k = 0; k < 4; k++) {
        const p = (row + (k >> 1)) * width + col + (k & 1);
        const r = input[4 * p]!;
        const g = input[4 * p + 1]!;
        const b = input[4 * p + 2]!;
        output[p] = 16 + ((66 * r + 129 * g + 25 * b + 128) >> 8);
        red += r;
        green += g;
        blue += b;
      }
      output[u++] = 128 + ((-38 * red - 74 * green + 112 * blue + 512) >> 10);
      output[v++] = 128 + ((112 * red - 94 * green - 18 * blue + 512) >> 10);
    }
  }
}

async function copyFrame(
  frame: VideoFrame,
  output: Uint8Array<ArrayBuffer>,
  scratch: Uint8Array<ArrayBuffer>,
) {
  const { rotation, flip } = frame as VideoFrame & { rotation?: number; flip?: boolean };
  if (
    frame.visibleRect?.width !== width ||
    frame.visibleRect.height !== height ||
    frame.displayWidth !== width ||
    frame.displayHeight !== height ||
    rotation ||
    flip
  )
    throw new CaptureError("Camera framing changed. Keep the camera upright at 640 × 480.");

  // The default copy layout packs the visible rectangle without row padding.
  if (frame.format === "I420") {
    await frame.copyTo(output);
  } else if (frame.format === "NV12") {
    await frame.copyTo(scratch);
    output.set(scratch.subarray(0, pixels));
    for (let i = 0; i < pixels / 4; i++) {
      output[pixels + i] = scratch[pixels + i * 2]!;
      output[pixels + pixels / 4 + i] = scratch[pixels + i * 2 + 1]!;
    }
  } else {
    await frame.copyTo(scratch, { format: "RGBA" });
    rgbaToI420(scratch, output);
  }
}

export async function recordSession(
  track: MediaStreamTrack,
  handle: FileSystemFileHandle,
  stop: AbortSignal,
  discard: AbortSignal,
  onProgress: (frames: number, elapsedUs: number) => void,
  maxSeconds: 60 | 300 = 300,
): Promise<CaptureResult> {
  const Source = processor();
  if (!Source || !captureSupported())
    throw new CaptureError("Recording needs a desktop browser with camera frame access.");
  const settings = track.getSettings();
  if (
    track.kind !== "video" ||
    settings.width !== width ||
    settings.height !== height ||
    settings.frameRate !== 30
  )
    throw new CaptureError("Choose a camera that delivers 640 × 480 at 30 FPS.");

  const interrupted = new CaptureError("The camera stopped unexpectedly. Please try again.");
  const cancelled = new CaptureError("Recording cancelled.");
  const occupied = new CaptureError("Choose a new, empty file to protect the existing recording.");
  const uncertain = new CaptureError(
    "Saving was interrupted. Check the chosen file before continuing.",
  );
  let failure: CaptureError | undefined;
  let reader: ReadableStreamDefaultReader<VideoFrame> | undefined;
  let writer: FileSystemWritableFileStream | undefined;
  let timer: number | undefined;
  let stopping = false;
  let committing = false;
  let cancellation: Promise<void> | undefined;
  let rollback: Promise<void> | undefined;
  function finish() {
    stopping = true;
    // Unblock a pending read even if the camera never delivers another frame.
    if (reader) cancellation ??= reader.cancel().catch(() => {});
  }
  function abandon(reason: CaptureError) {
    failure ??= reason;
    finish();
    if (writer) rollback ??= writer.abort().catch(() => {});
  }
  function check(starting = false) {
    if (failure) throw failure;
    if (discard.aborted || document.hidden || (starting && stop.aborted)) throw cancelled;
    if (!stopping && (!track.enabled || track.readyState !== "live" || track.muted))
      throw interrupted;
  }
  const cancel = () => abandon(cancelled);
  const hide = () => {
    if (document.hidden) cancel();
  };
  const lost = () => abandon(interrupted);
  stop.addEventListener("abort", finish);
  discard.addEventListener("abort", cancel);
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("pagehide", cancel);
  track.addEventListener("ended", lost);
  track.addEventListener("mute", lost);

  try {
    check(true);
    if ((await handle.getFile()).size) throw occupied;
    check(true);
    const options = { mode: "exclusive", keepExistingData: false };
    writer = await handle.createWritable(options);
    check(true);
    await writer.write(header);
    check(true);

    const timestampsUs: number[] = [];
    const packet = new Uint8Array(marker.length + pixels * 1.5);
    packet.set(marker);
    const image = packet.subarray(marker.length);
    const scratch = new Uint8Array(pixels * 4);
    const capturedAt = utcSeconds(new Date());
    let lastUpdate = -Infinity;
    reader = new Source({ track, maxBufferSize: 1 }).readable.getReader();
    timer = window.setTimeout(finish, maxSeconds * 1000);
    while (!stopping && timestampsUs.length < maxSeconds * 30) {
      const result = await reader.read();
      if (result.done) {
        if (!stopping) throw interrupted;
        break;
      }
      const frame = result.value;
      const timeUs = frame.timestamp;
      try {
        check();
        if (stopping) break;
        if (!Number.isSafeInteger(timeUs) || timeUs <= (timestampsUs.at(-1) ?? -1))
          throw new CaptureError("The camera clock was invalid or reset. Start a new recording.");
        if (timeUs - (timestampsUs[0] ?? timeUs) >= maxSeconds * 1_000_000) break;
        await copyFrame(frame, image, scratch);
      } finally {
        frame.close();
      }
      check();
      // Only one write can be pending. Reuse the buffers after it settles.
      await writer.write(packet);
      check();
      timestampsUs.push(timeUs);
      const now = performance.now();
      if (now - lastUpdate >= 250) {
        onProgress(timestampsUs.length, timeUs - timestampsUs[0]!);
        lastUpdate = now;
      }
    }
    finish();
    check();
    if (!timestampsUs.length) throw new CaptureError("No frames captured. Start a new recording.");
    if ((await handle.getFile()).size) throw occupied;
    check();
    // A browser may have committed its temporary file once close() starts.
    // Even if a later cancellation races completion, never claim the file is gone.
    committing = true;
    await writer.close();
    writer = undefined;
    const file = await handle.getFile();
    if (
      failure ||
      discard.aborted ||
      file.size !== header.length + timestampsUs.length * packet.length
    )
      throw uncertain;
    return { file, timestampsUs, capturedAt };
  } catch (error) {
    const reason = committing
      ? uncertain
      : (failure ??
        (error instanceof CaptureError
          ? error
          : new CaptureError("Recording failed. Check camera access and available disk space.")));
    abandon(reason);
    throw reason;
  } finally {
    window.clearTimeout(timer);
    stop.removeEventListener("abort", finish);
    discard.removeEventListener("abort", cancel);
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("pagehide", cancel);
    track.removeEventListener("ended", lost);
    track.removeEventListener("mute", lost);
    await cancellation;
    reader?.releaseLock();
    await rollback;
  }
}
