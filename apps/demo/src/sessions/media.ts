import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { frameUs, type SessionMedia } from "./session";

const width = 640;
const height = 480;
const marker = new TextEncoder().encode("FRAME\n");
const frameBytes = marker.length + (width * height * 3) / 2;

export class MediaError extends Error {}

async function read(file: File, start: number, length: number, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
    signal.throwIfAborted();
    if (bytes.byteLength === length) return bytes;
  } catch {
    // Native I/O errors may contain the selected path.
    signal.throwIfAborted();
  }
  throw new MediaError("Could not read the recording. Reopen the original local file.");
}

// Match the supported subset in tools/check_sessions.py. Count reserved fields
// so that, for example, two conflicting frame rates are never silently accepted.
function parseHeader(bytes: Uint8Array) {
  const end = bytes.indexOf(10);
  const [magic, ...tags] = String.fromCharCode(...bytes.subarray(0, end))
    .trimEnd()
    .split(/ +/);
  const fps = tags.includes("F30:1") ? 30 : 20;
  const session = tags.filter((tag) => tag.startsWith("XSLSESSION"));
  if (session.length && (session.length > 1 || session[0] !== "XSLSESSION=1" || fps !== 30))
    throw new MediaError("This SignLab recording has an unsupported session header.");
  if (
    end < 0 ||
    magic !== "YUV4MPEG2" ||
    tags.some((tag) => !/^[!-~]+$/.test(tag)) ||
    tags.filter((tag) => /^[WHIFC]/.test(tag)).length !== 5 ||
    !tags.includes("W640") ||
    !tags.includes("H480") ||
    !tags.includes("Ip") ||
    !tags.includes("F" + fps + ":1") ||
    !tags.some((tag) => ["C420", "C420jpeg", "C420mpeg2"].includes(tag))
  )
    throw new MediaError("Choose a 640 × 480 progressive Y4M recording at 20 or 30 FPS (4:2:0).");
  return { header: bytes.subarray(0, end + 1), fps, recorded: session.length === 1 } as const;
}

function checkMarker(bytes: Uint8Array, offset: number) {
  if (!marker.every((byte, i) => bytes[offset + i] === byte))
    throw new MediaError("A Y4M frame is missing its frame marker. Check the recording.");
}

export async function inspectMedia(
  file: File,
  signal: AbortSignal,
  progress?: (percent: number) => void,
): Promise<SessionMedia> {
  const { header, fps, recorded } = parseHeader(
    await read(file, 0, Math.min(1024, file.size), signal),
  );
  const headerBytes = header.length;
  const frames = (file.size - headerBytes) / frameBytes;
  if (!Number.isInteger(frames) || frames < 1)
    throw new MediaError("The recording is empty or has an incomplete frame.");
  if (frames > fps * 300) throw new MediaError("Choose a recording of five minutes or less.");

  // A five-minute pilot is over 4 GB. Each async file read yields to the browser
  // and holds at most nine frames (under 4 MiB), including the last short batch.
  const digest = sha256.create().update(header);
  try {
    let percent = 0;
    progress?.(0);
    for (let first = 0; first < frames; first += 9) {
      const count = Math.min(9, frames - first);
      const bytes = await read(file, headerBytes + first * frameBytes, count * frameBytes, signal);
      for (let i = 0; i < count; i++) checkMarker(bytes, i * frameBytes);
      digest.update(bytes);
      const next = Math.floor(((first + count) * 100) / frames);
      if (next !== percent) progress?.(next);
      percent = next;
    }
    signal.throwIfAborted();
    return {
      file,
      fps,
      recorded,
      frames,
      headerBytes,
      sha256: bytesToHex(digest.digest()),
      sourceStartUs: 0,
      timestampsUs: null,
    };
  } finally {
    digest.destroy();
  }
}

export async function drawFrame(
  media: SessionMedia,
  index: number,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
) {
  if (!Number.isInteger(index) || index < 0 || index >= media.frames)
    throw new MediaError("Choose a frame inside the recording.");
  const bytes = await read(media.file, media.headerBytes + index * frameBytes, frameBytes, signal);
  checkMarker(bytes, 0);
  // A seek may supersede a pending read. Check again just before the synchronous draw.
  signal.throwIfAborted();
  if (typeof VideoFrame === "undefined")
    throw new MediaError("Use a browser with WebCodecs support to review this recording.");
  try {
    const frame = new VideoFrame(bytes.subarray(marker.length), {
      format: "I420",
      codedWidth: width,
      codedHeight: height,
      timestamp: frameUs(media, index),
    });
    try {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error();
      ctx.resetTransform();
      ctx.drawImage(frame, 0, 0);
    } finally {
      frame.close();
    }
  } catch {
    throw new MediaError("This frame could not be displayed. Reopen the recording to try again.");
  }
}
