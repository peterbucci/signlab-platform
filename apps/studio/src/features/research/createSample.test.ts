import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { request } from "../../api/monitor";
import { createSample } from "./createSample";

vi.mock("../../api/monitor", () => ({ request: vi.fn() }));
const api = vi.mocked(request);
const fixture = {
  id: "dataset-version",
  dataset: "Five signs development",
  origin: "synthetic",
  route: "raw",
  train: 16,
  validation: 5,
  eligible: 21,
  grouped: 21,
  use: "extraction",
  digest: "fixture-digest",
};
const pending = "studio.pendingSample";
beforeEach(() => {
  localStorage.clear();
  api.mockReset();
});
afterEach(() => localStorage.clear());

test("registers the verified generated source and creates a separate experiment, without starting a job", async () => {
  api.mockResolvedValueOnce([{ ...fixture, id: null }]);
  api.mockResolvedValueOnce({});
  api.mockResolvedValueOnce([fixture]);
  api.mockResolvedValueOnce([]);
  api.mockResolvedValueOnce({});
  const result = await createSample(() => Promise.resolve({}));
  expect(result.experimentId).toBeTruthy();
  expect(api.mock.calls.map(([path]) => path)).toEqual([
    "datasets",
    "datasets",
    "datasets",
    "experiments",
    "experiments",
  ]);
  const writes = api.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(JSON.parse(writes[0]![1]!.body as string)).toEqual({ digest: fixture.digest });
  expect(JSON.parse(writes[1]![1]!.body as string)).toMatchObject({
    experiment_id: result.experimentId,
    version_id: fixture.id,
    streams: ["hands"],
  });
  expect(localStorage.getItem(pending)).toBeNull();
});

test("rejects an unverified source and retains the pending ID for deliberate retry", async () => {
  api.mockResolvedValueOnce([{ ...fixture, origin: "private" }]);
  await expect(createSample(() => Promise.resolve({}))).rejects.toThrow("Unverified fixture");
  expect(api).toHaveBeenCalledTimes(1);
  const previous = localStorage.getItem(pending);
  expect(previous).toBeTruthy();
  api.mockResolvedValueOnce([fixture]);
  api.mockResolvedValueOnce([{ experiment_id: previous, version_id: fixture.id }]);
  await expect(createSample(() => Promise.resolve({}))).resolves.toEqual({
    experimentId: previous,
  });
  expect(api.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
  expect(localStorage.getItem(pending)).toBeNull();
});

test("a failed launcher action makes no API calls", async () => {
  await expect(createSample(() => Promise.resolve({ error: "Unavailable" }))).resolves.toEqual({
    error: "Unavailable",
  });
  expect(api).not.toHaveBeenCalled();
  expect(localStorage.getItem(pending)).toBeTruthy();
});
