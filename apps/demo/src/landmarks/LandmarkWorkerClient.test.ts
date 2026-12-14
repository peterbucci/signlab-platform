import { describe, expect, it, vi } from "vitest";

import type { TimingEvent } from "../performance/timing";
import {
  LandmarkWorkerClient,
  type LandmarkClientEvent,
  type LandmarkWorkerPort,
} from "./LandmarkWorkerClient";
import {
  LANDMARK_WORKER_PROTOCOL_VERSION,
  absentBodyAnchors,
  absentHandSlots,
  type LandmarkWorkerInputMessage,
  type LandmarkWorkerOutputMessage,
  type ProcessLandmarkFrame,
} from "./protocol";

class ManualWorkerPort implements LandmarkWorkerPort {
  readonly posts: Array<{
    message: LandmarkWorkerInputMessage;
    transfer: readonly Transferable[];
  }> = [];
  readonly terminate = vi.fn();
  private messageListener: ((message: LandmarkWorkerOutputMessage) => void) | undefined;
  private errorListener: (() => void) | undefined;

  post(message: LandmarkWorkerInputMessage, transfer: readonly Transferable[] = []): void {
    this.posts.push({ message, transfer });
  }

  onMessage(listener: (message: LandmarkWorkerOutputMessage) => void): () => void {
    this.messageListener = listener;
    return () => {
      this.messageListener = undefined;
    };
  }

  onError(listener: () => void): () => void {
    this.errorListener = listener;
    return () => {
      this.errorListener = undefined;
    };
  }

  emit(message: LandmarkWorkerOutputMessage): void {
    this.messageListener?.(message);
  }

  fail(): void {
    this.errorListener?.();
  }
}

interface TestFrame {
  readonly bitmap: ImageBitmap;
  readonly close: ReturnType<typeof vi.fn>;
}

function frame(): TestFrame {
  const close = vi.fn();
  return { bitmap: { close } as unknown as ImageBitmap, close };
}

function ready(): LandmarkWorkerOutputMessage {
  return {
    type: "ready",
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    startupMs: 5,
    failureCount: 0,
  };
}

function completedFrame(message: ProcessLandmarkFrame): LandmarkWorkerOutputMessage {
  return {
    type: "frame",
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    frameId: message.frameId,
    relativeTimestampUs: message.relativeTimestampUs,
    taskTimestampMs: message.taskTimestampMs,
    valid: true,
    invalidReason: null,
    failureCode: null,
    hands: absentHandSlots(),
    bodyAnchors: absentBodyAnchors(),
    processingMs: 4,
    failureCount: 0,
  };
}

function processMessages(port: ManualWorkerPort): ProcessLandmarkFrame[] {
  return port.posts
    .map(({ message }) => message)
    .filter((message): message is ProcessLandmarkFrame => message.type === "process-frame");
}

describe("LandmarkWorkerClient", () => {
  it.each([true, false])(
    "releases a queued frame from before review without dispatch or loss (paused %s)",
    (paused) => {
      const port = new ManualWorkerPort();
      const timing = { record: vi.fn(), draining: false, paused: false, resumeSeq: 0 };
      const client = new LandmarkWorkerClient(port, vi.fn(), timing);
      client.initialize(new ArrayBuffer(1), new ArrayBuffer(0), true);
      port.emit(ready());
      const pending = frame();
      client.submitFrame(frame().bitmap, 100);
      client.submitFrame(pending.bitmap, 133);
      timing.paused = paused;
      timing.resumeSeq = 2;
      if (!paused) client.submitFrame(frame().bitmap, 166);
      port.emit(completedFrame(processMessages(port)[0]!));
      expect(pending.close).toHaveBeenCalledOnce();
      expect(client.metrics()).toMatchObject({ droppedFrames: 0, pendingFrames: 0 });
      expect(processMessages(port).map((m) => m.frameId)).toEqual(paused ? [0] : [0, 2]);
    },
  );

  it("requests single-hand tracking only for an explicit desktop session", async () => {
    for (const desktop of [false, true]) {
      const port = new ManualWorkerPort();
      const client = new LandmarkWorkerClient(port, vi.fn());
      const hand = new ArrayBuffer(1);
      const pose = new ArrayBuffer(0);
      client.initialize(hand, pose, desktop);
      expect(port.posts[0]).toEqual({
        message: {
          type: "initialize",
          protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
          ...(desktop && { desktop: true }),
          handModelBuffer: hand,
          poseModelBuffer: pose,
        },
        transfer: [hand, pose],
      });
      const closing = client.close();
      port.emit({
        type: "stopped",
        protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
        failureCount: 0,
      });
      await closing;
      expect(port.terminate).toHaveBeenCalledOnce();
    }
  });

  it("isolates rapid restarts while the old worker and its pending frame are busy", async () => {
    const trace: TimingEvent[] = [];
    const previous = new ManualWorkerPort();
    const oldEvents = vi.fn<(event: LandmarkClientEvent) => void>();
    const oldClient = new LandmarkWorkerClient(previous, oldEvents, {
      draining: false,
      record: (event) => trace.push(event),
    });
    oldClient.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
    previous.emit(ready());
    const active = frame();
    const displaced = frame();
    const pending = frame();
    oldClient.submitFrame(active.bitmap, 500);
    oldClient.submitFrame(displaced.bitmap, 550);
    oldClient.submitFrame(pending.bitmap, 600);
    const closing = oldClient.close();
    expect(oldClient.close()).toBe(closing);
    expect(oldClient.metrics()).toMatchObject({
      pendingFrames: 0,
      inFlightFrames: 0,
      droppedFrames: 1,
    });
    expect(displaced.close).toHaveBeenCalledOnce();
    expect(pending.close).toHaveBeenCalledOnce();
    expect(active.close).not.toHaveBeenCalled(); // Ownership transferred to the worker.
    expect(processMessages(previous)).toHaveLength(1);

    const next = new ManualWorkerPort();
    const currentEvents = vi.fn<(event: LandmarkClientEvent) => void>();
    const client = new LandmarkWorkerClient(next, currentEvents);
    client.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
    next.emit(ready());
    client.submitFrame(frame().bitmap, 30);
    // Both sessions legitimately use frame zero.
    const late = completedFrame(processMessages(previous)[0]!);
    previous.emit(late);
    previous.emit(ready());
    expect(oldEvents.mock.calls.map(([event]) => event.type)).toEqual(["ready", "frame-dropped"]);
    expect(currentEvents).toHaveBeenCalledOnce();
    expect(trace).toEqual([
      { kind: "dispatch", seq: 0 },
      { kind: "canceled", seq: 0 },
      { kind: "canceled", seq: 2 },
      { kind: "late" },
    ]);

    const stopped = {
      type: "stopped",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      failureCount: 0,
    } as const;
    previous.emit(stopped);
    await closing;
    expect(previous.terminate).toHaveBeenCalledOnce();
    previous.emit(late);
    next.emit(completedFrame(processMessages(next)[0]!));
    expect(currentEvents.mock.calls.map(([event]) => event.type)).toEqual(["ready", "frame"]);
    expect(currentEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({
        frameId: 0,
        relativeTimestampUs: 0,
      }),
    );
    const done = client.close();
    next.emit(stopped);
    await done;
    expect(next.terminate).toHaveBeenCalledOnce();
  });

  it("terminates a stalled worker and ignores its late reply after the timeout", async () => {
    vi.useFakeTimers();
    try {
      const port = new ManualWorkerPort();
      const emit = vi.fn();
      const client = new LandmarkWorkerClient(port, emit);
      client.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
      port.emit(ready());
      client.submitFrame(frame().bitmap, 0);
      const done = client.close(50);
      vi.advanceTimersByTime(50);
      await done;
      port.emit(completedFrame(processMessages(port)[0]!));
      expect(emit).toHaveBeenCalledOnce();
      expect(port.terminate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("times actual dispatch using source sequence numbers across queue replacements", () => {
    const port = new ManualWorkerPort();
    const events: LandmarkClientEvent[] = [];
    const record = vi.fn();
    const client = new LandmarkWorkerClient(port, (event) => events.push(event), {
      record,
      draining: false,
    });
    client.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
    port.emit(ready());
    client.submitFrame(frame().bitmap, 100, 7);
    client.submitFrame(frame().bitmap, 150, 8);
    client.submitFrame(frame().bitmap, 250, 10);
    expect(record.mock.calls).toEqual([[{ kind: "dispatch", seq: 7 }]]);
    expect(events.at(-1)).toMatchObject({ type: "frame-dropped", frameId: 8 });

    const duplicate = frame();
    expect(() => client.submitFrame(duplicate.bitmap, 251, 10)).toThrow("strictly increasing");
    expect(duplicate.close).toHaveBeenCalledOnce();
    port.emit(completedFrame(processMessages(port)[0]!));
    expect(record.mock.calls).toEqual([
      [{ kind: "dispatch", seq: 7 }],
      [{ kind: "dispatch", seq: 10 }],
    ]);
    expect(processMessages(port)[1]).toMatchObject({ frameId: 10, relativeTimestampUs: 150_000 });
  });

  it("keeps only one in-flight frame and the newest waiting frame under load", async () => {
    const port = new ManualWorkerPort();
    const events: LandmarkClientEvent[] = [];
    const client = new LandmarkWorkerClient(port, (event) => events.push(event));
    const handModel = new ArrayBuffer(2);
    const poseModel = new ArrayBuffer(3);
    client.initialize(handModel, poseModel);
    port.emit(ready());

    const frames = Array.from({ length: 10_000 }, frame);
    let maximumRetained = 0;
    for (const current of frames) {
      client.submitFrame(current.bitmap, 100);
      const metrics = client.metrics();
      maximumRetained = Math.max(maximumRetained, metrics.inFlightFrames + metrics.pendingFrames);
    }

    expect(port.posts[0]).toMatchObject({
      message: { type: "initialize", handModelBuffer: handModel, poseModelBuffer: poseModel },
      transfer: [handModel, poseModel],
    });
    expect(processMessages(port)).toHaveLength(1);
    expect(client.metrics()).toEqual({
      droppedFrames: 9_998,
      failureEvents: 0,
      inFlightFrames: 1,
      pendingFrames: 1,
    });
    expect(maximumRetained).toBe(2);

    const first = processMessages(port)[0];
    expect(first).toMatchObject({ frameId: 0, relativeTimestampUs: 0, taskTimestampMs: 0 });
    if (first === undefined) throw new Error("expected the first frame message");
    port.emit(completedFrame(first));

    const sent = processMessages(port);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      frameId: 9_999,
      relativeTimestampUs: 0,
      taskTimestampMs: 1,
    });
    expect(frames[0]?.close).not.toHaveBeenCalled();
    expect(frames[9_999]?.close).not.toHaveBeenCalled();
    expect(frames.slice(1, -1).every(({ close }) => close.mock.calls.length === 1)).toBe(true);

    const dropped = events.filter(({ type }) => type === "frame-dropped");
    expect(dropped).toHaveLength(9_998);
    expect(dropped.at(-1)).toEqual({
      type: "frame-dropped",
      frameId: 9_998,
      droppedFrames: 9_998,
    });
    expect(JSON.stringify(dropped)).not.toContain("bitmap");

    const latest = sent[1];
    if (latest === undefined) throw new Error("expected the newest frame message");
    port.emit(completedFrame(latest));
    const closing = client.close();
    port.emit({
      type: "stopped",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      failureCount: 0,
    });
    await closing;
    expect(port.terminate).toHaveBeenCalledTimes(1);
  });

  it("closes a waiting frame and terminates when the worker transport fails", async () => {
    const port = new ManualWorkerPort();
    const events: LandmarkClientEvent[] = [];
    const client = new LandmarkWorkerClient(port, (event) => events.push(event));
    client.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
    const waiting = frame();
    client.submitFrame(waiting.bitmap, 0);

    port.fail();

    expect(waiting.close).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toEqual({
      type: "worker-transport-failure",
      code: "extraction.worker.transport.failed",
      failureCount: 1,
    });
    expect(port.terminate).toHaveBeenCalledTimes(1);
    await expect(client.close()).resolves.toBeUndefined();
    expect(port.terminate).toHaveBeenCalledTimes(1);
  });

  it("makes an early stopped message terminal and clears retained-frame metrics", async () => {
    const port = new ManualWorkerPort();
    const client = new LandmarkWorkerClient(port, vi.fn());
    client.initialize(new ArrayBuffer(1), new ArrayBuffer(1));
    port.emit(ready());
    client.submitFrame(frame().bitmap, 0);

    port.emit({
      type: "stopped",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      failureCount: 0,
    });

    expect(client.metrics()).toMatchObject({ inFlightFrames: 0, pendingFrames: 0 });
    const rejected = frame();
    expect(() => client.submitFrame(rejected.bitmap, 1)).toThrow(
      "The landmark worker is not accepting frames",
    );
    expect(rejected.close).toHaveBeenCalledTimes(1);
    expect(port.terminate).toHaveBeenCalledTimes(1);
    await expect(client.close()).resolves.toBeUndefined();
  });
});
