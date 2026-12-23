import type { JobEvent } from "../../../../packages/contracts/jobs/types";

export interface Summary {
  handler?: "synthetic" | "video" | "raw" | "preview" | "build" | "fit" | "score";
  job_id: string;
  stage: "extraction" | "preprocessing" | "training" | "evaluation" | "export";
  status: JobEvent["status"];
  run_id: string | null;
  attempts: number;
  max_attempts: number;
  event_seq: number;
  output_id: string | null;
  created_at: string;
}
export interface Snapshot extends Summary {
  revision_id: string;
  experiment_id: string;
  seed: number | null;
  lease_expired: boolean;
}
export interface Batch {
  format: "signlab-events/1";
  job: Snapshot;
  events: JobEvent[];
  reset: boolean;
  trimmed_through: number;
}
export type Transport = "Connecting" | "Live" | "Polling" | "Disconnected" | "Complete";
export const terminal = (job: Summary) => ["succeeded", "failed", "cancelled"].includes(job.status);

export function state(job: Summary) {
  if (job.status === "queued") return job.attempts ? "Retrying" : "Waiting";
  if (job.status === "running" && job.attempts > 1) return "Retrying";
  return { running: "Running", succeeded: "Succeeded", failed: "Failed", cancelled: "Cancelled" }[
    job.status
  ];
}

export class Unpaired extends Error {}
export class UnknownJob extends Error {}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("/monitor/" + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(6500),
    ...init,
  });
  if (response.status === 401) throw new Unpaired();
  if (response.status === 404) throw new UnknownJob();
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Unavailable");
  return (await response.json()) as T;
}

// A full replay can have gaps only where the server pruned progress samples.
// Never apply speculative state from a later batch if the cursor chain broke.
export function reconcile(current: Batch | undefined, next: Batch, id: string): Batch {
  if (
    next.format !== "signlab-events/1" ||
    next.job.job_id !== id ||
    next.events.length > 23 ||
    (next.job.status === "succeeded") !== !!next.job.output_id
  )
    throw new Error("Invalid snapshot");
  if (current && current.job.event_seq > next.job.event_seq) return current;
  const prior = next.reset ? [] : (current?.events ?? []);
  let cursor = next.reset ? 0 : (current?.job.event_seq ?? 0);
  const events = prior.filter((e) => e.kind !== "progress" || e.seq > next.trimmed_through);
  for (const event of next.events) {
    if (event.seq <= cursor) continue;
    if (event.seq !== cursor + 1 && (!next.reset || event.seq - 1 > next.trimmed_through))
      throw new Error("Missing events");
    events.push(event);
    cursor = event.seq;
  }
  if (cursor !== next.job.event_seq || events.length > 23) throw new Error("Missing events");
  return { ...next, events };
}

// One transport at a time. No write or job creation path is reachable here.
export function follow(
  id: string,
  receive: (value: Batch | undefined, transport: Transport) => void,
  denied: (missing: boolean) => void,
) {
  let active = true;
  let current: Batch | undefined;
  let source: EventSource | undefined;
  let timer: number | undefined;
  let paint: number | undefined;
  let transport: Transport = "Connecting";
  let polls = 0;
  const path = "jobs/" + encodeURIComponent(id) + "/events";
  const url = () => path + (current ? "?after=" + current.job.event_seq : "");
  const draw = (mode: Transport) => {
    transport = mode;
    paint ??= window.setTimeout(() => {
      paint = undefined;
      if (active) receive(current, transport);
    }, 250);
  };
  function stopTransport() {
    window.clearTimeout(timer);
    source?.close();
    source = undefined;
  }
  function accept(next: Batch, mode: Transport) {
    current = reconcile(current, next, id);
    if (terminal(current.job)) {
      stopTransport();
      draw("Complete");
      return true;
    }
    draw(mode);
    return false;
  }
  async function poll() {
    try {
      const next = await request<Batch>(url());
      if (!active || accept(next, "Polling")) return;
      polls++;
      timer = window.setTimeout(polls >= 3 ? connect : () => void poll(), 1500);
    } catch (error) {
      if (!active) return;
      if (error instanceof Unpaired || error instanceof UnknownJob) {
        stopTransport();
        denied(error instanceof UnknownJob);
        return;
      }
      draw("Disconnected");
      timer = window.setTimeout(() => void poll(), 1500);
    }
  }
  function fallback() {
    stopTransport();
    if (active) void poll();
  }
  function connect() {
    polls = 0;
    if (!window.EventSource) {
      fallback();
      return;
    }
    const stream = new EventSource("/monitor/" + url() + (current ? "&" : "?") + "stream=true");
    source = stream;
    // Catch a silent or buffering proxy as well as explicit network errors.
    const watchdog = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fallback, 9000);
    };
    watchdog();
    stream.onmessage = (message: MessageEvent<string>) => {
      if (!active || source !== stream) return;
      try {
        if (message.data.length > 16384) throw new Error("Oversized batch");
        if (!accept(JSON.parse(message.data) as Batch, "Live")) watchdog();
      } catch {
        fallback();
      }
    };
    stream.onerror = () => {
      if (source === stream) fallback();
    };
  }
  function offline() {
    stopTransport();
    draw("Disconnected");
    timer = window.setTimeout(() => void poll(), 1500);
  }
  function lost() {
    if (source) offline();
  }
  window.addEventListener("offline", lost);
  connect();
  return () => {
    window.removeEventListener("offline", lost);
    active = false;
    stopTransport();
    window.clearTimeout(paint);
  };
}
