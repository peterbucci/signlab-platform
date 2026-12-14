import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { browserFrames } from "../camera/videoFrames";
import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../inference/candidateInferenceProtocol";
import type { LiveRecognitionSnapshot } from "../live/liveRecognitionSession";
import type {
  ModelBundleSession,
  ModelBundleStatus,
  VerifiedModelBundle,
} from "../modelBundle/modelBundleSession";
import type { TimingEvent } from "../performance/timing";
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
  it("uses only the installed desktop checkpoints, even if an old bundle is available", async () => {
    const { options, liveRuntime, modelBundleSession } = configured();
    const { result, getUserMedia, start } = mount({
      ...options,
      models: ["desktop-dense", "desktop-tcn"],
    });
    expect(result.current.selection).toEqual({ primary: "desktop-dense", compare: false });
    expect(modelBundleSession.load).not.toHaveBeenCalled();
    act(() => result.current.selectModels({ primary: "desktop-lstm", compare: true }));
    expect(result.current.selection.primary).toBe("desktop-dense");
    act(() => result.current.selectModels({ primary: "desktop-dense", compare: true }));
    await start();
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({ video: { frameRate: { ideal: 30 } } });
    expect(liveRuntime.loadAssets.mock.calls[0]?.[1]).toBe(true);
    expect(liveRuntime.createSession.mock.calls[0]![0]).toMatchObject({
      selection: { primary: "desktop-dense", compare: true },
    });
    act(() => result.current.selectModels({ primary: "desktop-tcn", compare: false }));
    expect(result.current.selection.primary).toBe("desktop-dense");
    act(result.current.stop);
    act(() => result.current.selectModels({ primary: "desktop-tcn", compare: false }));
    getUserMedia.mockResolvedValueOnce(cameraStream("front").stream);
    await start();
    expect(getUserMedia.mock.calls[1]![0]).toMatchObject({ video: { frameRate: { ideal: 30 } } });
    expect(liveRuntime.loadAssets.mock.calls[1]?.[1]).toBe(true);
    expect(liveRuntime.createSession.mock.calls[1]![0]).toMatchObject({
      selection: { primary: "desktop-tcn", compare: false },
    });
    act(result.current.stop);
  });

  it("starts the only available original model with comparison disabled", () => {
    const { result } = mount({ models: ["desktop-lstm"] });
    act(() => result.current.selectModels({ primary: "desktop-lstm", compare: true }));
    expect(result.current.selection).toEqual({ primary: "desktop-lstm", compare: false });
    expect(result.current.previewOnly).toBe(false);
  });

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

  it("discards delayed capture and old predictions after a switch or permission revocation", async () => {
    const { options, liveRuntime, close, submitFrame } = configured();
    const { start, result, getUserMedia } = mount(options);
    await start();
    const first = liveRuntime.createSession.mock.calls[0]![2];
    const capture = deferred<ImageBitmap>();
    liveRuntime.capture.mockReturnValueOnce(capture.promise);
    liveRuntime.request.mock.calls[0]![1](20, 1);
    const other = cameraStream("rear");
    getUserMedia.mockResolvedValueOnce(other.stream);
    await act(() => result.current.switchCamera("rear"));
    expect(close).toHaveBeenCalledOnce();
    expect(liveRuntime.createSession).toHaveBeenCalledTimes(2);
    const late = { close: vi.fn() };
    capture.resolve(late as unknown as ImageBitmap);
    await capture.promise;
    act(() => first({ ...ready, phase: "result" }));
    expect(late.close).toHaveBeenCalledOnce();
    expect(submitFrame).not.toHaveBeenCalled();
    expect(result.current.snapshot?.phase).toBe("ready");
    const second = liveRuntime.createSession.mock.calls[1]![2];
    act(() => {
      other.track.dispatchEvent(new Event("ended"));
    });
    act(() => second({ ...ready, phase: "result" }));
    expect(result.current.camera.status).toBe("interrupted");
    expect(result.current.snapshot).toBeNull();
    expect(close).toHaveBeenCalledTimes(2);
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

describe("opt-in recognition timing", () => {
  function instrument() {
    const config = configured();
    const events: TimingEvent[] = [];
    const timing = {
      draining: false,
      record: (event: TimingEvent) => {
        events.push(event);
      },
    };
    return { ...config, ...mount({ ...config.options, timing }), timing, events };
  }

  it("records only the permission wait on a denied request", async () => {
    const { start, getUserMedia, events } = instrument();
    getUserMedia.mockRejectedValueOnce(new DOMException("private device", "NotAllowedError"));
    await start();
    expect(events).toEqual([{ kind: "permissionStart" }, { kind: "permissionEnd" }]);
  });

  it("counts callbacks from zero and finishes a pending capture while draining", async () => {
    const { start, liveRuntime, submitFrame, timing, events, unmount } = instrument();
    await start();
    expect(liveRuntime.createSession.mock.calls[0]![3]).toBe(timing);
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    liveRuntime.capture.mockResolvedValueOnce(bitmap);
    liveRuntime.request.mock.calls[0]![1](12.5, 40);
    await Promise.resolve();
    expect(submitFrame).toHaveBeenCalledWith(bitmap, 12.5, 0);
    const pending = deferred<ImageBitmap>();
    liveRuntime.capture.mockReturnValueOnce(pending.promise);
    liveRuntime.request.mock.calls[1]![1](162.5, 43);
    timing.draining = true;
    pending.resolve(bitmap);
    await pending.promise;
    expect(submitFrame).toHaveBeenLastCalledWith(bitmap, 162.5, 1);
    expect(liveRuntime.request).toHaveBeenCalledTimes(2);
    unmount();
    expect(events).toEqual([
      { kind: "permissionStart" },
      { kind: "permissionEnd" },
      { kind: "ready" },
      { kind: "callback", seq: 0, mediaMs: 12.5, presented: 40 },
      { kind: "captured", seq: 0 },
      { kind: "callback", seq: 1, mediaMs: 162.5, presented: 43 },
      { kind: "captured", seq: 1 },
      { kind: "stop" },
    ]);
  });

  it("ignores a previously scheduled callback when the measured interval has ended", async () => {
    const { start, liveRuntime, timing, events } = instrument();
    await start();
    timing.draining = true;
    liveRuntime.request.mock.calls[0]![1](300);
    expect(liveRuntime.capture).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ kind: "ready" });
  });

  it("counts a canceled capture once and discards its late bitmap", async () => {
    const { start, liveRuntime, events, unmount } = instrument();
    await start();
    const pending = deferred<ImageBitmap>();
    liveRuntime.capture.mockReturnValueOnce(pending.promise);
    liveRuntime.request.mock.calls[0]![1](300);
    unmount();
    const close = vi.fn();
    pending.resolve({ close } as unknown as ImageBitmap);
    await pending.promise;
    expect(close).toHaveBeenCalledOnce();
    expect(events.slice(3)).toEqual([
      { kind: "callback", seq: 0, mediaMs: 300, presented: undefined },
      { kind: "canceled", seq: 0 },
      { kind: "stop" },
    ]);
  });

  it("distinguishes capture errors from cancellation and stops exactly once", async () => {
    const { start, liveRuntime, events, unmount } = instrument();
    await start();
    liveRuntime.capture.mockRejectedValueOnce(new Error("private details"));
    await act(async () => {
      liveRuntime.request.mock.calls[0]![1](400, 25);
      await Promise.resolve();
    });
    unmount();
    expect(events.slice(3)).toEqual([
      { kind: "callback", seq: 0, mediaMs: 400, presented: 25 },
      { kind: "captureFailed", seq: 0 },
      { kind: "failure" },
      { kind: "stop" },
    ]);
  });

  it("separates presentation from results superseded or stopped before their paint estimate", async () => {
    const { start, liveRuntime, events, result } = instrument();
    await start();
    const request = vi.fn<typeof requestAnimationFrame>().mockReturnValue(1);
    const cancel = vi.fn<typeof cancelAnimationFrame>();
    vi.stubGlobal("requestAnimationFrame", request);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const publish = liveRuntime.createSession.mock.calls[0]![2];
    const prediction: LiveRecognitionSnapshot = {
      phase: "result",
      failureCode: null,
      stableResult: {
        type: "result",
        requestId: 0,
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        bundle: { id: "private", version: "1" },
        backend: "wasm",
        decision: { kind: "abstain" },
        reason: "below_threshold",
        rankedScores: [],
        timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 3, totalMs: 6 },
      },
    };
    act(() => publish(prediction));
    act(() => publish({ ...prediction, phase: "watching" }));
    expect(request).toHaveBeenCalledOnce();
    request.mock.calls[0]![0](15);
    expect(events.slice(3)).toEqual([{ kind: "commit", requestId: 0 }]);
    request.mock.calls[1]![0](31);
    expect(events.at(-1)).toEqual({ kind: "present", requestId: 0 });
    act(() =>
      publish({ ...prediction, stableResult: { ...prediction.stableResult!, requestId: 1 } }),
    );
    request.mockReturnValue(42);
    request.mock.calls[2]![0](45);
    request.mockReturnValue(43);
    act(() =>
      publish({ ...prediction, stableResult: { ...prediction.stableResult!, requestId: 2 } }),
    );
    act(result.current.stop);
    expect(cancel.mock.calls).toEqual([[42], [43]]);
    expect(events.slice(5)).toEqual([
      { kind: "commit", requestId: 1 },
      { kind: "unpresented", requestId: 1 },
      { kind: "commit", requestId: 2 },
      { kind: "unpresented", requestId: 2 },
      { kind: "stop" },
    ]);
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
    const published = [];
    for (let frame = 1; frame <= 20; frame++) {
      const before = result.current.snapshot;
      clock.mockReturnValue(1000 + frame * 50);
      act(() => onState(watching(frame + 2)));
      if (before !== result.current.snapshot) published.push(frame);
    }
    expect(published).toEqual([5, 10, 15, 20]);
    const cooldown = watching(22);
    act(() =>
      onState({
        ...cooldown,
        diagnostics: { ...cooldown.diagnostics!, detectorState: "cooldown" },
      }),
    );
    expect(result.current.snapshot?.diagnostics?.detectorState).toBe("cooldown");
    act(() => onState(watching(22)));
    expect(result.current.snapshot?.diagnostics?.detectorState).toBe("not_ready");
    act(() => onState({ ...watching(23), phase: "recording" }));
    expect(result.current.snapshot?.phase).toBe("recording");
    act(() => onState({ ...watching(24), phase: "classifying" }));
    expect(result.current.snapshot?.phase).toBe("classifying");
    expect(result.current.snapshot?.diagnostics?.processedFrames).toBe(24);
  });
});
