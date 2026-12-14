import { excludedByPause, type TimingSink } from "../performance/timing";

export interface VideoFrames {
  request(
    video: HTMLVideoElement,
    callback: (timestampMs: number, presentedFrames?: number) => void,
  ): number;
  cancel(video: HTMLVideoElement, requestId: number): void;
  capture(video: HTMLVideoElement): Promise<ImageBitmap>;
}

export const browserFrames: VideoFrames = {
  request(video, callback) {
    return video.requestVideoFrameCallback((_now, metadata) =>
      callback(metadata.mediaTime * 1000, metadata.presentedFrames),
    );
  },
  cancel(video, requestId) {
    video.cancelVideoFrameCallback(requestId);
  },
  capture: (video) => globalThis.createImageBitmap(video),
};

// Only one capture can be pending. Landmark scheduling belongs to the worker client.
export function watchFrames(
  video: HTMLVideoElement,
  frames: VideoFrames,
  submit: (bitmap: ImageBitmap, timestampMs: number, skipped: number, seq?: number) => void,
  onError: () => void,
  timing?: TimingSink,
) {
  let requestId: number | null = null;
  let stopped = false;
  let previousPresented: number | undefined;
  let nextSeq = 0;
  let pendingCapture: number | undefined;

  function schedule() {
    if (stopped || timing?.draining) return;
    try {
      requestId = frames.request(video, (timestampMs, presented) => {
        requestId = null;
        if (stopped || timing?.draining) return;
        if (timing?.paused) {
          schedule();
          return;
        }
        if (timing) {
          if (nextSeq === timing.resumeSeq) previousPresented = undefined;
          pendingCapture = nextSeq++;
          timing.record({ kind: "callback", seq: pendingCapture, mediaMs: timestampMs, presented });
        }
        // Count compositor frames without a callback, excluding preview before readiness.
        const skipped =
          presented === undefined || previousPresented === undefined
            ? 0
            : Math.max(0, presented - previousPresented - 1);
        previousPresented = presented;
        void capture(timestampMs, skipped);
      });
    } catch {
      onError();
    }
  }

  async function capture(timestampMs: number, skipped: number) {
    try {
      const bitmap = await frames.capture(video);
      // createImageBitmap may resolve after stop or a change of camera.
      if (stopped) return bitmap.close();
      const seq = pendingCapture;
      pendingCapture = undefined;
      if (seq !== undefined && excludedByPause(timing, seq)) {
        bitmap.close();
      } else {
        if (seq !== undefined) timing?.record({ kind: "captured", seq });
        submit(bitmap, timestampMs, skipped, seq);
      }
    } catch {
      if (pendingCapture !== undefined) {
        const seq = pendingCapture;
        pendingCapture = undefined;
        if (excludedByPause(timing, seq)) return schedule();
        timing?.record({ kind: "captureFailed", seq });
      }
      if (!stopped) onError();
      return;
    }
    schedule();
  }

  schedule();
  return () => {
    stopped = true;
    if (pendingCapture !== undefined) {
      timing?.record({ kind: "canceled", seq: pendingCapture });
      pendingCapture = undefined;
    }
    if (requestId !== null) frames.cancel(video, requestId);
    requestId = null;
  };
}
