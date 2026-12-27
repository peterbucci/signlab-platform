import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { follow, reconcile, state, type Batch } from "../../api/monitor";
import { Details } from "./Details";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const sample: Batch = {
  format: "signlab-events/1",
  reset: true,
  trimmed_through: 0,
  job: {
    job_id: "job",
    stage: "training",
    status: "running",
    lease_expired: false,
    created_at: "2026-01-01T00:00:00Z",
    attempts: 1,
    max_attempts: 2,
    run_id: "seed-seven",
    event_seq: 3,
    output_id: null,
    seed: 7,
    revision_id: "revision",
    experiment_id: "experiment",
  },
  events: [],
};
const entry = {
  ordinal: 1,
  attempt_id: "attempt-one",
  occurred_at: sample.job.created_at,
  completed: null,
  total: null,
  status: "running" as const,
};
sample.events = [
  { ...entry, seq: 1, ordinal: null, attempt_id: null, kind: "submitted", status: "queued" },
  { ...entry, seq: 2, kind: "claimed" },
  { ...entry, seq: 3, kind: "progress", completed: 5, total: 5 },
];

test("a full counter and a disconnected feed cannot mark a job successful", () => {
  render(<Details batch={sample} transport="Disconnected" cancel={() => undefined} />);
  expect(screen.getByText("Verifying output")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("last confirmed");
  expect(screen.queryByText("Succeeded")).toBeNull();
  expect(screen.getByText("Cancel job").hasAttribute("disabled")).toBe(true);
  expect(() =>
    reconcile(sample, { ...sample, job: { ...sample.job, status: "succeeded" } }, "job"),
  ).toThrow();
});

test("replay keeps attempts separate and resets the counter for a retry", () => {
  const retry: Batch = {
    ...sample,
    reset: false,
    job: { ...sample.job, event_seq: 5, attempts: 2 },
    events: [
      { ...entry, seq: 4, kind: "expired", status: "queued" },
      { ...entry, seq: 5, kind: "claimed", ordinal: 2, attempt_id: "attempt-two" },
    ],
  };
  const merged = reconcile(sample, retry, "job");
  expect(state(merged.job)).toBe("Retrying");
  expect(reconcile(merged, retry, "job").events).toEqual(merged.events);
  expect(reconcile(merged, sample, "job")).toBe(merged);
  render(<Details batch={merged} transport="Polling" />);
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByText("attempt-one")).toBeTruthy();
  expect(screen.getByText("attempt-two")).toBeTruthy();
  fireEvent.click(screen.getByText("Lineage & identifiers"));
  expect(screen.getByText("seed-seven")).toBeTruthy();
});

test("only an explicit reset can skip evicted progress", () => {
  const gap: Batch = {
    ...sample,
    job: { ...sample.job, event_seq: 9 },
    trimmed_through: 8,
    events: [
      ...sample.events.slice(0, 2),
      { ...entry, seq: 9, kind: "progress", completed: 1, total: 5 },
    ],
  };
  expect(() => reconcile(sample, { ...gap, reset: false }, "job")).toThrow();
  expect(reconcile(sample, gap, "job").events.map((e) => e.seq)).toEqual([1, 2, 9]);
  expect(() => reconcile(undefined, gap, "different")).toThrow();
});

test("waiting, retry and terminal states remain distinct", () => {
  expect(state({ ...sample.job, status: "queued", attempts: 0 })).toBe("Waiting");
  expect(state({ ...sample.job, status: "queued" })).toBe("Retrying");
  for (const status of ["failed", "cancelled", "succeeded", "running"] as const)
    expect(state({ ...sample.job, status }).toLowerCase()).toBe(status);
});

test("a burst of duplicate frames schedules one render and zero submissions", () => {
  vi.useFakeTimers();
  let listener: (e: MessageEvent<string>) => void = () => undefined;
  const close = vi.fn();
  class Stream {
    close = close;
    set onmessage(next: typeof listener) {
      listener = next;
    }
  }
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("EventSource", Stream);
  const paint = vi.fn();
  const stop = follow("job", paint, vi.fn());
  const message = new MessageEvent<string>("message", { data: JSON.stringify(sample) });
  for (let n = 0; n < 100; n++) listener(message);
  vi.advanceTimersByTime(249);
  expect(paint).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(paint).toHaveBeenCalledTimes(1);
  stop();
  vi.advanceTimersByTime(10000);
  expect(fetch).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

test("preview progress preserves cancellation and leaves the full log in Jobs", () => {
  const cancel = vi.fn();
  const batch: Batch = {
    ...sample,
    job: { ...sample.job, handler: "preview", stage: "preprocessing" },
  };
  const { rerender } = render(
    <Details compactPreview batch={batch} transport="Live" cancel={cancel} />,
  );
  expect(screen.getByText("Verifying preview…")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View job" }).getAttribute("href")).toBe("#jobs/job");
  expect(screen.queryByText("Activity")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(cancel).not.toHaveBeenCalled();
  rerender(<Details compactPreview batch={batch} transport="Disconnected" cancel={cancel} />);
  expect(screen.getByText("Reconnecting to preview…")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Confirm cancellation" }).hasAttribute("disabled"),
  ).toBe(true);
  rerender(<Details compactPreview batch={batch} transport="Live" cancel={cancel} />);
  fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  expect(cancel).toHaveBeenCalledTimes(1);
  rerender(<Details batch={batch} transport="Live" cancel={cancel} />);
  expect(screen.getByText("Activity")).toBeTruthy();
  expect(screen.getByText("Attempt history")).toBeTruthy();
});
