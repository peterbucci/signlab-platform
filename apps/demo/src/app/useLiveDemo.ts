import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useCameraSession, type CameraEnvironment } from "../camera/useCameraSession";
import { browserFrames, watchFrames, type VideoFrames } from "../camera/videoFrames";
import {
  loadLandmarkModelAssets,
  type LandmarkModelAssetBuffers,
} from "../landmarks/landmarkModelAssets";
import {
  LiveRecognitionSession,
  type DesktopObserver,
  type LiveRecognitionSessionOptions,
  type LiveRecognitionSnapshot,
} from "../live/liveRecognitionSession";
import {
  installedModels,
  type ModelId,
  type InferenceBundle,
  type ModelSelection,
} from "../modelBundle/comparisonModels";
import type { ModelBundleSession, VerifiedModelBundle } from "../modelBundle/modelBundleSession";
import type { TimingSink } from "../performance/timing";

type BundleLoader = Pick<ModelBundleSession, "status" | "load"> &
  Partial<Pick<ModelBundleSession, "rollback">>;
type LiveSession = Pick<LiveRecognitionSession, "initialize" | "close" | "submitFrame">;
type InferenceFactory = LiveRecognitionSessionOptions["createInferenceClient"];

export interface LiveRuntime extends VideoFrames {
  loadAssets(signal: AbortSignal, desktop: boolean): Promise<LandmarkModelAssetBuffers>;
  createSession(
    bundle: InferenceBundle,
    buffers: LandmarkModelAssetBuffers,
    onState: (snapshot: LiveRecognitionSnapshot) => void,
    timing?: TimingSink,
    observer?: () => DesktopObserver | undefined,
    createInferenceClient?: InferenceFactory,
  ): LiveSession;
}

export interface LiveDemoOptions {
  readonly compareInitially?: boolean;
  readonly cameraEnvironment?: CameraEnvironment;
  readonly models?: readonly ModelId[];
  readonly modelBundleUrl?: string;
  readonly modelBundleSession?: BundleLoader;
  readonly liveRuntime?: LiveRuntime;
  readonly timing?: TimingSink;
  readonly observer?: () => DesktopObserver | undefined;
  readonly createInferenceClient?: InferenceFactory;
}

const browserRuntime: LiveRuntime = {
  ...browserFrames,
  loadAssets: (signal, desktop) =>
    loadLandmarkModelAssets(
      undefined,
      signal,
      desktop || import.meta.env.SIGNLAB_HAND_ONLY === true,
    ),
  createSession: (bundle, taskBuffers, onState, timing, observer, createInferenceClient) =>
    new LiveRecognitionSession({
      bundle,
      taskBuffers,
      onState,
      timing,
      createInferenceClient,
      get observer() {
        return observer?.();
      },
    }),
};

// Reference loaders are opt-in. The interactive demo never reads a cached
// SignLab bundle or contacts its manifest endpoint.
function useVerifiedBundle(loader: BundleLoader | undefined, url: string) {
  const [status, setStatus] = useState<ModelBundleSession["status"]>(
    loader?.status ?? { phase: "idle", active: null },
  );
  const [bundle, setBundle] = useState<VerifiedModelBundle | null>(null);
  const pending = useRef<AbortController | null>(null);

  const activate = useCallback(
    async (action: "load" | "rollback") => {
      if (!loader || !url) return false;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const { signal } = controller;
      const report = (next: typeof status) => {
        if (!signal.aborted) setStatus(next);
      };
      try {
        const verified =
          action === "load"
            ? await loader.load(url, report, signal)
            : await loader.rollback?.(report);
        if (!verified || signal.aborted) return false;
        setBundle(verified);
        return true;
      } catch {
        // The loader reports a sanitized failure and retains any previously verified bundle.
        report(loader.status);
        return false;
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    },
    [loader, url],
  );

  useEffect(() => {
    if (!url) return;
    // Strict Mode probes effects twice. Only start the load for the surviving mount.
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) void activate("load");
    });
    return () => {
      disposed = true;
      pending.current?.abort();
    };
  }, [activate, url]);

  return { status, bundle, activate };
}

const DIAGNOSTIC_INTERVAL_MS = 250;

function runRecognition(
  video: HTMLVideoElement,
  bundle: InferenceBundle,
  runtime: LiveRuntime,
  publish: (state: LiveRecognitionSnapshot) => void,
  timing?: TimingSink,
  observer?: () => DesktopObserver | undefined,
  createInferenceClient?: InferenceFactory,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let session: LiveSession | undefined;
  let stopFrames: (() => void) | undefined;
  let last: LiveRecognitionSnapshot | undefined;
  let nextUpdateMs = 0;
  let missedCallbacks = 0;

  const close = () => {
    if (signal.aborted) return;
    controller.abort();
    stopFrames?.();
    const completion = session?.close();
    if (completion) timing?.closing?.(completion);
    timing?.record({ kind: "stop" });
  };

  const fail = (failureCode = "live.recognition.startup.failed") => {
    if (signal.aborted) return;
    timing?.record({ kind: "failure" });
    close();
    publish({ phase: "failed", stableResult: null, failureCode });
  };

  const onState = (state: LiveRecognitionSnapshot) => {
    if (signal.aborted) return;
    const { phase, stableResult, failureCode, diagnostics } = state;
    if (phase === "failed") return fail(failureCode ?? undefined);
    if (phase === "ready" && !stopFrames) timing?.record({ kind: "ready" });
    const now = performance.now();
    // Keep the visible change between Resetting and Watching immediate too.
    const cooling = diagnostics?.detectorState === "cooldown";
    const wasCooling = last?.diagnostics?.detectorState === "cooldown";
    if (
      phase !== last?.phase ||
      (phase === "watching" && cooling !== wasCooling) ||
      stableResult !== last.stableResult ||
      failureCode !== last.failureCode ||
      now >= nextUpdateMs
    ) {
      last = {
        phase,
        stableResult,
        failureCode,
        diagnostics: diagnostics && {
          ...diagnostics,
          droppedFrames: diagnostics.droppedFrames + missedCallbacks,
        },
      };
      nextUpdateMs = now + DIAGNOSTIC_INTERVAL_MS;
      publish(last);
    }
    if (session && phase === "ready" && !stopFrames) {
      const client = session;
      stopFrames = watchFrames(
        video,
        runtime,
        (bitmap, time, skipped, seq) => {
          missedCallbacks += skipped;
          if (seq === undefined) client.submitFrame(bitmap, time);
          else client.submitFrame(bitmap, time, seq);
        },
        () => fail("live.recognition.capture.failed"),
        timing,
      );
    }
  };

  async function initialize() {
    try {
      const assets = await runtime.loadAssets(signal, "selection" in bundle);
      if (signal.aborted) return;
      session = runtime.createSession(
        bundle,
        assets,
        onState,
        timing,
        observer,
        createInferenceClient,
      );
      await session.initialize();
    } catch {
      fail();
    }
  }

  void initialize();
  return close;
}

const loading: LiveRecognitionSnapshot = {
  phase: "loading",
  stableResult: null,
  failureCode: null,
};

export function useLiveDemo({
  compareInitially = false,
  cameraEnvironment,
  models = installedModels,
  modelBundleUrl = "",
  modelBundleSession,
  liveRuntime = browserRuntime,
  timing,
  observer,
  createInferenceClient,
}: LiveDemoOptions = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [selection, setSelection] = useState<ModelSelection>(() => ({
    primary: models[0] ?? "desktop-dense",
    compare: compareInitially && models.length > 1,
  }));
  const loader = models.length ? undefined : modelBundleSession;
  const {
    status: referenceStatus,
    bundle: reference,
    activate,
  } = useVerifiedBundle(loader, loader ? modelBundleUrl.trim() : "");
  const desktop = models.length > 0;
  const bundle = useMemo<InferenceBundle | null>(
    () => (desktop ? { id: selection.primary, version: "1", selection } : reference),
    [desktop, selection, reference],
  );
  const bundleStatus: ModelBundleSession["status"] = desktop
    ? { phase: "ready", active: { id: selection.primary, version: "1" } }
    : referenceStatus;
  const {
    state: camera,
    canRequest,
    stop,
    ...controls
  } = useCameraSession(cameraEnvironment, timing, desktop ? 30 : 20);
  const [snapshot, setSnapshot] = useState<LiveRecognitionSnapshot | null>(null);
  const runtimeFailed = snapshot?.phase === "failed";
  const running = camera.status === "active" && camera.stream !== null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = camera.stream;
    return () => {
      video.srcObject = null;
    };
  }, [camera.stream]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !bundle || !running || runtimeFailed) return;
    const close = runRecognition(
      video,
      bundle,
      liveRuntime,
      (next) => {
        setSnapshot(next);
        if (next.phase === "failed") stop();
      },
      timing,
      observer,
      createInferenceClient,
    );
    return () => {
      close();
      setSnapshot((current) => (current?.phase === "failed" ? current : null));
    };
  }, [
    bundle,
    running,
    runtimeFailed,
    liveRuntime,
    camera.stream,
    stop,
    timing,
    observer,
    createInferenceClient,
  ]);

  const requestId =
    running && bundle && !runtimeFailed ? snapshot?.stableResult?.requestId : undefined;
  const decision = snapshot?.stableResult?.decision;
  useLayoutEffect(() => {
    if (!timing || requestId === undefined) return;
    if (import.meta.env.SIGNLAB_BENCHMARK === true && decision)
      timing.committedLabel?.(
        requestId,
        decision.kind === "target" ? decision.label : decision.kind,
      );
    timing.record({ kind: "commit", requestId });
    // The first callback precedes paint. The next estimates presentation after a paint opportunity.
    let frame: number | undefined = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = undefined;
        timing.record({ kind: "present", requestId });
      });
    });
    return () => {
      if (frame === undefined) return;
      cancelAnimationFrame(frame);
      timing.record({ kind: "unpresented", requestId });
    };
  }, [decision, requestId, timing]);

  const retrySetup = () => {
    if (runtimeFailed) setSnapshot(null);
    if (bundleStatus.phase === "error") void activate("load");
  };

  const restorePrevious = async () => {
    if (await activate("rollback")) setSnapshot(null);
  };

  return {
    videoRef,
    selection,
    selectModels(next: ModelSelection) {
      if (camera.stream || camera.status === "requesting" || camera.status === "switching") return;
      if (!models.includes(next.primary)) return;
      setSelection({ ...next, compare: models.length > 1 && next.compare });
      setSnapshot(null);
    },
    camera,
    ...controls,
    stop,
    canStart: canRequest && !camera.stream && camera.status !== "requesting",
    bundleStatus,
    snapshot: runtimeFailed ? snapshot : running && bundle ? (snapshot ?? loading) : null,
    previewOnly:
      runtimeFailed || (!bundle && (!modelBundleUrl.trim() || bundleStatus.phase === "error")),
    retryAvailable: runtimeFailed || bundleStatus.phase === "error",
    retrySetup,
    rollbackAvailable: bundleStatus.rollbackAvailable === true && !!loader?.rollback,
    restorePrevious,
  } as const;
}
