import { describe, expect, it, vi } from "vitest";

import { watchFrames, type VideoFrames } from "./videoFrames";

function watch() {
  const timing = { draining: false, paused: false, resumeSeq: 0, record: vi.fn() };
  let show: Parameters<VideoFrames["request"]>[1];
  const video = document.createElement("video");
  const close = vi.fn();
  const bitmap = { close } as unknown as ImageBitmap;
  const capture = vi.fn(() => Promise.resolve(bitmap));
  const cancel = vi.fn();
  const submit = vi.fn();
  const fail = vi.fn();
  const stop = watchFrames(
    video,
    {
      request(_, callback) {
        show = callback;
        return 1;
      },
      capture,
      cancel,
    },
    submit,
    fail,
    timing,
  );
  const present = (n: number) => show(n * 33, n);
  return { timing, present, capture, cancel, submit, fail, bitmap, close, stop };
}

describe("watchFrames during manual review", () => {
  it("leaves the preview running without capturing or counting skipped preview frames", async () => {
    const { timing, present, capture, cancel, submit, bitmap, stop } = watch();
    present(1);
    await Promise.resolve();
    timing.paused = true;
    timing.resumeSeq = 1;
    present(2);
    present(80);
    expect(capture).toHaveBeenCalledOnce();
    expect(timing.record).toHaveBeenCalledTimes(2);
    timing.paused = false;
    present(81);
    await Promise.resolve();
    present(84);
    await Promise.resolve();
    expect(submit.mock.calls).toEqual([
      [bitmap, 33, 0, 0],
      [bitmap, 2673, 0, 1],
      [bitmap, 2772, 2, 2],
    ]);
    timing.paused = true;
    stop();
    expect(cancel).toHaveBeenCalledOnce();
    present(85);
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it.each(["resolved", "rejected"])(
    "ignores a %s bitmap from before an immediate resume",
    async (outcome) => {
      const { timing, present, capture, submit, fail, bitmap, close, stop } = watch();
      if (outcome === "rejected") capture.mockRejectedValueOnce(new Error("Old frame"));
      present(1);
      timing.paused = true;
      timing.resumeSeq = 1;
      timing.paused = false;
      await Promise.resolve();
      expect(close).toHaveBeenCalledTimes(outcome === "resolved" ? 1 : 0);
      expect(fail).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      present(2);
      await Promise.resolve();
      expect(submit).toHaveBeenCalledWith(bitmap, 66, 0, 1);
      stop();
    },
  );
});
