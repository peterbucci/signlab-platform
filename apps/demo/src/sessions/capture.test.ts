import { describe, expect, it, vi } from "vitest";
import { captureSupported, recordSession } from "./capture";

const pixels = 640 * 480;

class Frame {
  readonly visibleRect = { width: 640, height: 480 };
  readonly displayWidth = 640;
  readonly displayHeight = 480;
  readonly close = vi.fn();
  constructor(
    readonly timestamp: number,
    readonly format = "I420",
  ) {}
  copyTo(data: Uint8Array, options?: VideoFrameCopyToOptions) {
    if (this.format === "NV12") {
      data.fill(42, 0, pixels);
      data.set([17, 19, 23, 29], pixels);
    } else if (this.format === "BGRA") {
      expect(options?.format).toBe("RGBA");
      data.fill(0);
      for (const p of [0, 1, 640, 641]) data.set([255, 0, 0, 255], 4 * p);
    } else {
      data.fill(7);
      data[639] = 25;
    }
    return Promise.resolve([]);
  }
}

function camera(frames: Frame[]) {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("VideoFrame", Frame);
  const cancel = vi.fn();
  const input = new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(frame);
    },
    cancel,
  });
  vi.stubGlobal(
    "MediaStreamTrackProcessor",
    class {
      readonly readable = input;
    },
  );
  const settings = { width: 640, height: 480, frameRate: 30 };
  const track = Object.assign(new EventTarget(), {
    kind: "video",
    enabled: true,
    readyState: "live",
    muted: false,
    getSettings: () => settings,
  });
  const stop = new AbortController();
  const discard = new AbortController();
  const packets: Uint8Array[] = [];
  let size = 0;
  const writer = {
    write: vi.fn((data: Uint8Array) => {
      packets.push(data.slice());
      return Promise.resolve();
    }),
    close: vi.fn(() => {
      size = packets.reduce((sum, bytes) => sum + bytes.length, 0);
      return Promise.resolve();
    }),
    abort: vi.fn(() => Promise.resolve()),
  };
  const handle = {
    getFile: vi.fn(() => Promise.resolve({ size })),
    createWritable: vi.fn(() => Promise.resolve(writer)),
  };
  const progress = vi.fn();
  const start = (duration?: 60 | 300) =>
    recordSession(
      track as unknown as MediaStreamTrack,
      handle as unknown as FileSystemFileHandle,
      stop.signal,
      discard.signal,
      progress,
      duration,
    );
  return {
    start,
    input,
    cancel,
    track,
    settings,
    progress,
    writer,
    packets,
    handle,
    stop,
    discard,
  };
}

describe("private session capture", () => {
  it("stops guided practice on the source clock before writing a frame beyond one minute", async () => {
    const end = new Frame(60_000_050);
    const c = camera([new Frame(50), end]);
    expect((await c.start(60)).timestampsUs).toEqual([50]);
    expect(end.close).toHaveBeenCalledOnce();
  });

  it("writes one planar Y4M packet per delivered frame, preserving orientation, gaps and time", async () => {
    const frames = [new Frame(90), new Frame(33423, "NV12"), new Frame(109000, "BGRA")];
    const c = camera(frames);
    expect(captureSupported()).toBe(true);
    const saved = c.start();
    await vi.waitFor(() => expect(c.packets.length).toBe(4));
    c.stop.abort();
    const result = await saved;
    expect(result.timestampsUs).toEqual([90, 33423, 109000]);
    expect(result.capturedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    const header = new TextDecoder().decode(c.packets[0]);
    expect(header).toBe("YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420jpeg XSLSESSION=1\n");
    expect(result.file.size).toBe(header.length + 460806 * 3);
    for (const packet of c.packets.slice(1)) {
      expect(new TextDecoder().decode(packet.subarray(0, 6))).toBe("FRAME\n");
      expect(packet.length).toBe(460806);
    }
    const [a, b, d] = c.packets.slice(1).map((packet) => packet.subarray(6));
    expect([a![0], a![639]]).toEqual([7, 25]);
    expect([b![0], b![pixels], b![pixels + 1], b![384000], b![384001]]).toEqual([
      42, 17, 23, 19, 29,
    ]);
    expect([d![0], d![2], d![pixels], d![384000]]).toEqual([82, 16, 90, 240]);
    expect(c.writer.abort).not.toHaveBeenCalled();
    expect(c.writer.close).toHaveBeenCalledOnce();
    expect(c.input.locked).toBe(false);
    for (const frame of frames) expect(frame.close).toHaveBeenCalledOnce();
  });

  it("stops at five minutes on the source clock without stretching or adding frames", async () => {
    const last = new Frame(300000100);
    const c = camera([new Frame(100), last]);
    expect((await c.start()).timestampsUs).toEqual([100]);
    expect(last.close).toHaveBeenCalledOnce();
    expect(c.cancel).toHaveBeenCalledOnce();
  });

  it("refuses unsupported cameras and occupied files without creating a writer", async () => {
    const c = camera([]);
    c.settings.frameRate = 20;
    await expect(c.start()).rejects.toThrow(/30 FPS/);
    c.settings.frameRate = 30;
    c.handle.getFile.mockResolvedValueOnce({ size: 2048 });
    await expect(c.start()).rejects.toThrow(/empty file/);
    vi.stubGlobal("MediaStreamTrackProcessor", undefined);
    expect(captureSupported()).toBe(false);
    await expect(c.start()).rejects.toThrow(/browser/);
    expect(c.handle.createWritable).not.toHaveBeenCalled();
  });

  it("rejects repeated timestamps, closes the offending frame and rolls back", async () => {
    const frames = [new Frame(4), new Frame(4)];
    const c = camera(frames);
    await expect(c.start()).rejects.toThrow(/camera clock/);
    expect(c.writer.abort).toHaveBeenCalledOnce();
    expect(c.writer.close).not.toHaveBeenCalled();
    for (const f of frames) expect(f.close).toHaveBeenCalledOnce();
  });

  it("discards a take if the camera starts mirroring its frames", async () => {
    const frame = Object.assign(new Frame(120), { flip: true });
    const c = camera([frame]);
    await expect(c.start()).rejects.toThrow(/framing changed/);
    expect(frame.close).toHaveBeenCalledOnce();
    expect(c.writer.abort).toHaveBeenCalledOnce();
  });

  it("checks again for existing footage just before committing the take", async () => {
    const c = camera([new Frame(0)]);
    c.progress.mockImplementationOnce(() => c.stop.abort());
    c.handle.getFile.mockResolvedValueOnce({ size: 0 }).mockResolvedValueOnce({ size: 9 });
    await expect(c.start()).rejects.toThrow(/empty file/);
    expect(c.writer.abort).toHaveBeenCalledOnce();
    expect(c.writer.close).not.toHaveBeenCalled();
  });

  it("warns when discard races a close the browser may already have committed", async () => {
    const c = camera([new Frame(0)]);
    c.progress.mockImplementationOnce(() => c.stop.abort());
    c.writer.close.mockImplementationOnce(() => {
      c.discard.abort();
      return Promise.resolve();
    });
    await expect(c.start()).rejects.toThrow(/Check the chosen file/);
    expect(c.writer.abort).toHaveBeenCalledOnce();
  });

  it.each(["ended", "hide", "discard", "stop"])(
    "unblocks stalled capture on %s without saving empty files",
    async (action) => {
      const c = camera([]);
      const result = c.start();
      await vi.waitFor(() => expect(c.input.locked).toBe(true));
      if (action === "stop") c.stop.abort();
      if (action === "discard") c.discard.abort();
      if (action === "hide") window.dispatchEvent(new Event("pagehide"));
      if (action === "ended") c.track.dispatchEvent(new Event("ended"));
      await expect(result).rejects.toThrow(/No frames|unexpectedly|cancelled/);
      expect(c.writer.abort).toHaveBeenCalledOnce();
      expect(c.writer.close).not.toHaveBeenCalled();
      expect(c.input.locked).toBe(false);
    },
  );

  it("awaits the disk before reading another frame and honors discard during stop", async () => {
    const next = new Frame(44444);
    const c = camera([new Frame(11111), next]);
    let unblock!: () => void;
    c.writer.write
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            unblock = resolve;
          }),
      );
    const pending = c.start();
    await vi.waitFor(() => expect(c.writer.write).toHaveBeenCalledTimes(2));
    expect(next.close).not.toHaveBeenCalled();
    c.stop.abort();
    c.discard.abort();
    unblock();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(c.writer.abort).toHaveBeenCalledOnce();
    expect(c.writer.close).not.toHaveBeenCalled();
  });

  it("keeps native error details private after a failed disk write", async () => {
    const frame = new Frame(7);
    const c = camera([frame]);
    c.writer.write
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("private filename"));
    await expect(c.start()).rejects.toThrow(
      /^Recording failed\. Check camera access and available disk space\.$/,
    );
    expect(frame.close).toHaveBeenCalledOnce();
    expect(c.writer.abort).toHaveBeenCalledOnce();
    expect(c.writer.close).not.toHaveBeenCalled();
  });
});
