/// <reference types="node" />
// @vitest-environment node

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { drawFrame, inspectMedia, MediaError } from "./media";

const capture = "YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420jpeg XSLSESSION=1\n";
const legacy = "YUV4MPEG2 C420mpeg2 Ip F20:1 W640 H480\n";
const frame = 460806;
const signal = new AbortController().signal;

function fixture(frames = 1, header = capture, corrupt = -1) {
  const parts: BlobPart[] = [header];
  for (let i = 0; i < frames; i++)
    parts.push(i === corrupt ? "BAD!!\n" : "FRAME\n", new Uint8Array(frame - 6).fill(i));
  return new File(parts, "sensitive-name.y4m");
}

describe("private Y4M review", () => {
  it("hashes the exact file in bounded frame batches and identifies SignLab captures", async () => {
    const file = fixture(10);
    const expected = createHash("sha256")
      .update(new Uint8Array(await file.arrayBuffer()))
      .digest("hex");
    const slice = vi.spyOn(file, "slice");
    const progress: number[] = [];
    const media = await inspectMedia(file, signal, (p) => progress.push(p));
    expect(media).toMatchObject({
      fps: 30,
      frames: 10,
      headerBytes: capture.length,
      recorded: true,
      sha256: expected,
      sourceStartUs: 0,
      timestampsUs: null,
    });
    expect(progress).toEqual([0, 90, 100]);
    expect(slice.mock.calls.map(([start, end]) => end! - start!)).toEqual([1024, 9 * frame, frame]);
  });

  it("keeps historical media at its original rate and distinguishes external Y4M", async () => {
    expect(await inspectMedia(fixture(1, legacy), signal)).toMatchObject({
      fps: 20,
      recorded: false,
    });
    const external = legacy.replace("F20", "F30").replace("C420mpeg2", "C420");
    expect(await inspectMedia(fixture(1, external), signal)).toMatchObject({
      fps: 30,
      recorded: false,
    });
  });

  it.each([
    "YUV4MPEG2 W640 H480 F30:1 Ip C420",
    capture.replace("W640", "W1920"),
    capture.replace("Ip", "It"),
    capture.replace("C420jpeg", "C420p10"),
    legacy.replace("F20:1", "F30000:1001"),
    legacy.replace("F20:1", "F20:1 F30:1"),
    capture.replace("XSLSESSION=1", "XSLSESSION=2"),
    capture.replace("XSLSESSION=1", "XSLSESSION=1 XSLSESSION=1"),
    capture.replace("F30", "F20"),
  ])("rejects incompatible or ambiguous headers (%#)", async (header) => {
    await expect(inspectMedia(fixture(1, header), signal)).rejects.toThrow(MediaError);
  });

  it("rejects absent, short or trailing data and a broken marker in the last batch", async () => {
    const file = fixture();
    for (const input of [
      fixture(0),
      new File([file.slice(0, -1)], file.name),
      new File([file, "x"], file.name),
      fixture(10, capture, 9),
    ])
      await expect(inspectMedia(input, signal)).rejects.toThrow(MediaError);
  });

  it.each([
    [capture, 9001],
    [legacy, 6001],
  ] as const)("checks duration before reading frame batches (%#)", async (header, frames) => {
    const file = fixture(1, header);
    Object.defineProperty(file, "size", { value: header.length + frame * frames });
    const read = vi.spyOn(file, "slice");
    await expect(inspectMedia(file, signal)).rejects.toThrow(/five minutes/);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stops a scan on cancellation and sanitizes native errors", async () => {
    const cancel = new AbortController();
    const file = fixture(10);
    const read = vi.spyOn(file, "slice");
    await expect(
      inspectMedia(file, cancel.signal, (p) => {
        if (p > 0) cancel.abort();
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(read).toHaveBeenCalledTimes(2);
    read.mockImplementation(() => {
      throw new Error(file.name);
    });
    await expect(inspectMedia(file, signal)).rejects.toThrow(
      "Could not read the recording. Reopen the original local file.",
    );
  });

  it("seeks to exact I420 bytes, discards superseded reads and closes frames even on failure", async () => {
    const media = await inspectMedia(fixture(3, legacy), signal);
    const opened = vi.fn();
    const closed = vi.fn();
    vi.stubGlobal(
      "VideoFrame",
      class {
        constructor(data: Uint8Array, init: VideoFrameBufferInit) {
          opened(data[0], data.length, init);
        }
        close() {
          closed();
        }
      },
    );
    const drawImage = vi.fn();
    const resetTransform = vi.fn();
    const canvas = {
      getContext: () => ({ drawImage, resetTransform }),
    } as unknown as HTMLCanvasElement;
    const cancel = new AbortController();
    const first = drawFrame(media, 0, canvas, cancel.signal);
    cancel.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(drawFrame(media, 3, canvas, signal)).rejects.toThrow(MediaError);
    await drawFrame(media, 2, canvas, signal);
    expect(opened).toHaveBeenCalledExactlyOnceWith(2, 460800, {
      format: "I420",
      codedWidth: 640,
      codedHeight: 480,
      timestamp: 100000,
    });
    expect(resetTransform).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledOnce();
    expect(closed).toHaveBeenCalledOnce();
    drawImage.mockImplementation(() => {
      throw new Error(media.file.name);
    });
    await expect(drawFrame(media, 1, canvas, signal)).rejects.toThrow(MediaError);
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
