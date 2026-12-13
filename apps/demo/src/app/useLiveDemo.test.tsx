import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { browserFrames } from "../camera/videoFrames";
import type { LiveRecognitionSnapshot } from "../live/liveRecognitionSession";
import type {
  ModelBundleSession,
  ModelBundleStatus,
  VerifiedModelBundle,
} from "../modelBundle/modelBundleSession";
import { useLiveDemo, type LiveDemoOptions, type LiveRuntime } from "./useLiveDemo";

const ready = { phase: "ready", stableResult: null, failureCode: null } as const;
const assets = { handModelBuffer: new ArrayBuffer(1), poseModelBuffer: new ArrayBuffer(1) };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function cameraStream(deviceId: string) {
  const track = Object.assign(new EventTarget(), {
    enabled: true,
    getSettings: () => ({ deviceId }),
    stop: vi.fn(),
  });
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { track, stream };
}

function mount(options: LiveDemoOptions = {}) {
  const { track, stream } = cameraStream("front");
  const getUserMedia = vi.fn<MediaDevices["getUserMedia"]>().mockResolvedValue(stream);
  const page = Object.assign(new EventTarget(), { hidden: false });
  const cameraEnvironment = {
    document: page,
    isSecureContext: true,
    mediaDevices: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue([]) },
  };
  const { result, unmount } = renderHook(
    () =>
      useLiveDemo({
        cameraEnvironment,
        modelBundleUrl: "",
        ...options,
      }),
    { wrapper: StrictMode },
  );
  const video = document.createElement("video");
  result.current.videoRef.current = video;
  const start = async () => {
    await act(() => result.current.start());
  };
  return { result, track, stream, getUserMedia, page, unmount, video, start };
}

function configured() {
  const bundle = { id: "fixture", version: "2" } as VerifiedModelBundle;
  const previous = { ...bundle, version: "1" };
  const modelBundleSession = {
    status: { phase: "idle", active: null } as ModelBundleStatus,
    load: vi.fn<ModelBundleSession["load"]>((_url, report) => {
      report?.({ phase: "ready", active: bundle, source: "network", rollbackAvailable: true });
      return Promise.resolve(bundle);
    }),
    rollback: vi.fn<ModelBundleSession["rollback"]>((report) => {
      report?.({ phase: "ready", active: previous, source: "rollback" });
      return Promise.resolve(previous);
    }),
  };
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const submitFrame = vi.fn<() => number>().mockReturnValue(1);
  const liveRuntime = {
    loadAssets: vi.fn<LiveRuntime["loadAssets"]>().mockResolvedValue(assets),
    createSession: vi.fn<LiveRuntime["createSession"]>((_bundle, _assets, onState) => ({
      initialize: () => {
        onState(ready);
        return Promise.resolve();
      },
      close,
      submitFrame,
    })),
    request: vi.fn<LiveRuntime["request"]>().mockReturnValue(8),
    cancel: vi.fn<LiveRuntime["cancel"]>(),
    capture: vi.fn<LiveRuntime["capture"]>(),
  };
  const options = { modelBundleUrl: "/bundle/", modelBundleSession, liveRuntime };
  return { options, modelBundleSession, liveRuntime, close, submitFrame };
}

describe("live camera lifecycle", () => {
  it("requires a gesture, requests video only and releases the preview on stop", async () => {
    const { result, getUserMedia, start, video, stream, track } = mount();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.previewOnly).toBe(true);
    await start();
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({
      audio: false,
      video: { frameRate: { ideal: 20 } },
    });
    expect(video.srcObject).toBe(stream);
    expect(result.current.snapshot).toBeNull();
    act(result.current.stop);
    expect(video.srcObject).toBeNull();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("allows retry after denial, pause, camera switch, and safe recovery from disconnection", async () => {
    const { result, getUserMedia, start, track } = mount();
    getUserMedia.mockRejectedValueOnce(
      new DOMException("private device details", "NotAllowedError"),
    );
    await start();
    expect(result.current.camera.status).toBe("denied");
    expect(result.current.camera.message).not.toContain("private device");
    expect(result.current.canStart).toBe(true);
    await start();
    act(result.current.pause);
    expect(track.enabled).toBe(false);
    act(result.current.resume);
    expect(track.enabled).toBe(true);
    const other = cameraStream("rear");
    getUserMedia.mockResolvedValueOnce(other.stream);
    await act(() => result.current.switchCamera("rear"));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(result.current.camera.stream).toBe(other.stream);
    act(() => {
      other.track.dispatchEvent(new Event("ended"));
    });
    expect(result.current.camera.status).toBe("interrupted");
    expect(result.current.canStart).toBe(true);
  });

  it("discards a permission grant received after navigating away", async () => {
    const grant = deferred<MediaStream>();
    const { result, getUserMedia, stream, track, unmount } = mount();
    getUserMedia.mockReturnValue(grant.promise);
    act(() => {
      void result.current.start();
    });
    unmount();
    grant.resolve(stream);
    await grant.promise;
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("stops camera and workers when hidden and ignores a late failure", async () => {
    const { options, liveRuntime, close } = configured();
    const { result, track, video, page, start } = mount(options);
    expect(liveRuntime.loadAssets).not.toHaveBeenCalled();
    await start();
    expect(result.current.snapshot?.phase).toBe("ready");
    const onState = liveRuntime.createSession.mock.calls[0]![2];
    page.hidden = true;
    act(() => {
      page.dispatchEvent(new Event("visibilitychange"));
    });
    expect(liveRuntime.cancel).toHaveBeenCalledWith(video, 8);
    expect(close).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    act(() => onState({ ...ready, phase: "failed" }));
    expect(result.current.snapshot).toBeNull();
  });

  it("aborts pending asset loads on stop and never starts a stale session", async () => {
    const { options, liveRuntime } = configured();
    const pending = deferred<typeof assets>();
    liveRuntime.loadAssets.mockReturnValue(pending.promise);
    const { result, start } = mount(options);
    await start();
    const signal = liveRuntime.loadAssets.mock.calls[0]![0];
    act(result.current.stop);
    expect(signal.aborted).toBe(true);
    pending.resolve(assets);
    await pending.promise;
    expect(liveRuntime.createSession).not.toHaveBeenCalled();
  });

  it("only submits one capture at a time and closes any bitmap resolved after teardown", async () => {
    const { options, liveRuntime, submitFrame, close } = configured();
    const { start, unmount, track } = mount(options);
    await start();
    const first = { close: vi.fn() } as unknown as ImageBitmap;
    liveRuntime.capture.mockResolvedValueOnce(first);
    liveRuntime.request.mock.calls[0]![1](12.5);
    await Promise.resolve();
    expect(submitFrame).toHaveBeenCalledWith(first, 12.5);
    const pending = deferred<ImageBitmap>();
    liveRuntime.capture.mockReturnValueOnce(pending.promise);
    liveRuntime.request.mock.calls[1]![1](20);
    expect(liveRuntime.request).toHaveBeenCalledTimes(2);
    unmount();
    const late = { close: vi.fn() };
    pending.resolve(late as unknown as ImageBitmap);
    await pending.promise;
    expect(late.close).toHaveBeenCalledOnce();
    expect(submitFrame).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("uses media time in milliseconds, independent of callback delivery time", () => {
    const video = document.createElement("video");
    const receive = vi.fn();
    video.requestVideoFrameCallback = (callback) => {
      callback(32100, { mediaTime: 1.125, presentedFrames: 44 } as VideoFrameCallbackMetadata);
      return 5;
    };
    browserFrames.request(video, receive);
    expect(receive).toHaveBeenCalledWith(1125, 44);
  });
});

describe("recognition and recovery", () => {
  it("starts one verification in Strict Mode and aborts on navigation", async () => {
    const { options, modelBundleSession } = configured();
    const pending = deferred<VerifiedModelBundle>();
    modelBundleSession.load.mockReturnValue(pending.promise);
    const { unmount } = mount(options);
    await Promise.resolve();
    expect(modelBundleSession.load).toHaveBeenCalledOnce();
    const signal = modelBundleSession.load.mock.calls[0]![2];
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("stops capture after an invalid landmarker asset and permits explicit preview only", async () => {
    const { options, liveRuntime } = configured();
    liveRuntime.loadAssets.mockRejectedValue(new Error("landmark.models.digest_mismatch"));
    const { start, result, track, getUserMedia } = mount(options);
    await start();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(result.current.previewOnly).toBe(true);
    expect(liveRuntime.createSession).not.toHaveBeenCalled();
    const preview = cameraStream("other");
    getUserMedia.mockResolvedValueOnce(preview.stream);
    await start();
    expect(result.current.camera.stream).toBe(preview.stream);
    expect(liveRuntime.loadAssets).toHaveBeenCalledOnce();
  });

  it("closes workers and stops tracks if frame callbacks are unavailable", async () => {
    const { options, liveRuntime, close } = configured();
    liveRuntime.request.mockImplementation(() => {
      throw new TypeError("requestVideoFrameCallback unavailable");
    });
    const { start, result, track } = mount(options);
    await start();
    expect(result.current.snapshot?.failureCode).toBe("live.recognition.capture.failed");
    expect(track.stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps the preview available after bundle verification fails and supports retry and rollback", async () => {
    const { options, modelBundleSession, liveRuntime, close } = configured();
    const load = modelBundleSession.load.getMockImplementation()!;
    modelBundleSession.load.mockImplementation(() => {
      modelBundleSession.status = { phase: "error", active: null };
      return Promise.reject(new Error("unverified"));
    });
    const { start, result } = mount(options);
    await start();
    expect(result.current.previewOnly).toBe(true);
    expect(liveRuntime.createSession).not.toHaveBeenCalled();
    modelBundleSession.load.mockImplementation(load);
    await act(() => {
      result.current.retrySetup();
      return Promise.resolve();
    });
    expect(result.current.snapshot?.phase).toBe("ready");
    expect(result.current.rollbackAvailable).toBe(true);
    await act(result.current.restorePrevious);
    expect(close).toHaveBeenCalledOnce();
    expect(liveRuntime.createSession.mock.calls[1]![0].version).toBe("1");
    expect(result.current.bundleStatus.source).toBe("rollback");
  });

  it("releases camera and workers on failure, then requires an explicit retry", async () => {
    const { options, liveRuntime, close } = configured();
    const { start, result, track } = mount(options);
    await start();
    const onState = liveRuntime.createSession.mock.calls[0]![2];
    act(() => onState({ ...ready, phase: "failed", failureCode: "live.worker.failed" }));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(result.current.previewOnly).toBe(true);
    expect(result.current.snapshot?.failureCode).toBe("live.worker.failed");
    act(result.current.retrySetup);
    expect(result.current.previewOnly).toBe(false);
    expect(result.current.camera.stream).toBeNull();
  });

  it("throttles diagnostics without delaying phase transitions", async () => {
    const { options, liveRuntime } = configured();
    const { start, result } = mount(options);
    await start();
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    const onState = liveRuntime.createSession.mock.calls[0]![2];
    liveRuntime.capture.mockResolvedValue({ close: vi.fn() } as unknown as ImageBitmap);
    liveRuntime.request.mock.calls[0]![1](1000, 20);
    await Promise.resolve();
    liveRuntime.request.mock.calls[1]![1](1150, 23);
    await Promise.resolve();
    function watching(processedFrames: number): LiveRecognitionSnapshot {
      return {
        ...ready,
        phase: "watching",
        diagnostics: {
          detectorState: "not_ready",
          landmarkState: "no_hands",
          detectedHands: 0,
          processedFrames,
          droppedFrames: 1,
          backend: "wasm",
          bundle: null,
        },
      };
    }
    act(() => onState(watching(1)));
    act(() => onState(watching(2)));
    expect(result.current.snapshot?.diagnostics?.processedFrames).toBe(1);
    expect(result.current.snapshot?.diagnostics?.droppedFrames).toBe(3);
    clock.mockReturnValue(1250);
    act(() => onState(watching(3)));
    expect(result.current.snapshot?.diagnostics?.processedFrames).toBe(3);
    act(() => onState({ ...watching(4), phase: "recording" }));
    expect(result.current.snapshot?.phase).toBe("recording");
  });
});
