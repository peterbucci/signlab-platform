import { describe, expect, it, vi } from "vitest";
import { openSession } from "./files";
import {
  clockStats,
  draft,
  exportIssue,
  frameUs,
  manifest,
  permissionIssue,
  resume,
  sourceId,
  utcSeconds,
  validateInterval,
  type Interval,
  type Session,
} from "./session";

const day = 86_400_000;
const date = (offset: number) => utcSeconds(new Date(Date.now() + day * offset));
const hello: Interval = {
  first: 1,
  last: 2,
  label: "hello",
  scenarios: ["close"],
  reviewed: true,
  truncated: false,
};
const idle: Interval = {
  first: 3,
  last: 3,
  label: "inactive",
  scenarios: ["idle"],
  reviewed: true,
  truncated: false,
};
function example(): Session {
  return {
    capturedAt: date(-2),
    permission: { signer: "anon", reference: "approval-1", use: "tuning", expiresAt: date(10) },
    media: {
      file: new File([], "test-1.y4m"),
      headerBytes: 56,
      frames: 4,
      fps: 30,
      recorded: true,
      sha256: "0".repeat(64),
      sourceStartUs: 500_000,
      timestampsUs: [500_000, 533_001, 566_745, 600_420],
    },
    intervals: [hello, idle],
  };
}

describe("reviewing the original camera clock", () => {
  it("keeps real handoff times, converts inclusive frames to exclusive ends and bounds the final edge", () => {
    const s = example();
    expect(frameUs(s.media, 2)).toBe(566745);
    expect(frameUs(s.media, 4)).toBe(633753);
    const result = manifest(s, true, "tuning-1").sessions[0]!;
    expect(result).toMatchObject({
      id: "test-1",
      sourceStartUs: 500000,
      durationUs: 133333,
      split: "development",
      intervals: [
        { startUs: 533001, endUs: 600420, label: "hello" },
        { startUs: 600420, endUs: 633333, label: "inactive" },
      ],
    });
    expect(result).not.toHaveProperty("timestampsUs");
    expect(() => manifest(s, false, "v1")).toThrow(/Confirm/);
    s.permission.use = "evaluation";
    expect(manifest(s, true, "v1").sessions[0]!.split).toBe("evaluation");
  });
  it("retains irregular and drifting clocks in a draft while blocking timed export", () => {
    const s = example();
    s.media.timestampsUs = [500000, 533333, 600000, 633333];
    expect(clockStats(s.media).irregular).toBe(1);
    expect(exportIssue(resume(draft(s), s.media, s.permission))).toMatch(/Uneven/);
    s.media.timestampsUs = [500000, 546000, 592000, 638000];
    expect(clockStats(s.media)).toEqual({ irregular: 0, driftUs: 38000 });
    expect(exportIssue(s)).toMatch(/Uneven/);
    s.media.timestampsUs = null;
    expect(exportIssue(s)).toMatch(/timing/);
    s.media.recorded = false;
    expect(exportIssue(s)).toBeNull();
    s.media.fps = 20;
    expect(frameUs(s.media, 2)).toBe(600000);
    expect(exportIssue(s)).toMatch(/20 FPS/);
  });
  it("never promotes unmarked or disputed footage to reviewed input", () => {
    const s = example();
    s.intervals = [];
    expect(exportIssue(s)).toMatch(/at least one/);
    s.intervals = [{ ...hello, reviewed: false, truncated: true }];
    expect(resume(draft(s), s.media, s.permission).intervals).toEqual(s.intervals);
    expect(() => manifest(s, true, "v1")).toThrow(/draft/);
    s.intervals = [idle, hello];
    expect(exportIssue(s)).toMatch(/order/);
  });
  it("rejects invalid scenarios, marks outside the file and overlap with a previous end", () => {
    for (const bad of [
      { first: -1 },
      { first: 1.2 },
      { last: 4 },
      { last: 0 },
      { truncated: true },
      { scenarios: ["idle"] },
      { scenarios: ["fast", "slow"] },
      { scenarios: ["close", "close"] },
      { scenarios: ["unrelated"] },
      { label: "other" },
      { label: "inactive" },
    ] as Partial<Interval>[])
      expect(validateInterval({ ...hello, ...bad }, [], 4)).toBeTruthy();
    expect(validateInterval({ ...idle, first: 2 }, [hello], 4)).toMatch(/overlaps/);
    expect(
      validateInterval({ ...idle, scenarios: ["pause", "lost_hands"] }, [hello], 4),
    ).toBeNull();
    expect(
      validateInterval({ ...idle, label: "other", scenarios: ["unrelated"] }, [hello], 4),
    ).toBeNull();
  });
});

describe("resuming an approved review", () => {
  it("explains which files to reopen before reading private video", async () => {
    const {
      media: { file: video },
      permission,
    } = example();
    const read = vi.spyOn(video, "slice");
    const open = (files: File[]) =>
      openSession(files, permission, "", "", new AbortController().signal, vi.fn());
    const diagnostics = new File([], "private.json");
    const load = vi
      .fn()
      .mockResolvedValue(JSON.stringify({ format: "signlab-guided-diagnostics/2" }));
    diagnostics.text = load;
    await expect(open([diagnostics])).rejects.toThrow(/Y4M.*review JSON/);
    expect(load).not.toHaveBeenCalled();
    await expect(open([video, diagnostics])).rejects.toThrow(/Re-evaluate Saved Attempts/);
    load.mockResolvedValue(JSON.stringify({ format: "signlab-guided-accuracy/1" }));
    await expect(open([video, diagnostics])).rejects.toThrow(/Download review/);
    expect(read).not.toHaveBeenCalled();
  });

  it("checks retention, capture dates and private IDs", () => {
    const { permission: p } = example();
    expect(permissionIssue(p, date(-721))).toMatch(/730/);
    expect(permissionIssue(p, date(1))).toMatch(/recording/);
    expect(permissionIssue({ ...p, expiresAt: date(-1) }, date(-2))).toMatch(/future/);
    expect(permissionIssue({ ...p, signer: "Full Name" }, date(-2))).toMatch(/IDs/);
    expect(() => sourceId(new File([], "test.2.y4m"))).toThrow(/private filename/);
  });
  it("checks the original permission and source before the first video read", async () => {
    const s = example();
    const video = s.media.file;
    const read = vi.spyOn(video, "slice");
    const saved = draft(s);
    for (const change of [
      { signer: "different" },
      { use: "evaluation" },
      { reference: "other" },
      { expiresAt: date(-1) },
    ]) {
      const data = { ...saved, permission: { ...s.permission, ...change } };
      const file = {
        name: "a.json",
        size: 500,
        text: () => Promise.resolve(JSON.stringify(data)),
      } as File;
      await expect(
        openSession([file, video], s.permission, "", "", new AbortController().signal, vi.fn()),
      ).rejects.toThrow(/differs/);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it("rejects a swapped video, missing or malformed camera times and duplicate annotations", () => {
    const s = example();
    const saved = draft(s);
    expect(resume(saved, s.media, s.permission)).toEqual(s);
    for (const change of [
      { sha256: "wrong" },
      { frames: 5 },
      { source: "other" },
      { timestampsUs: null },
      { timestampsUs: [500000, 500000, 501000, 502000] },
      { timestampsUs: [500000] },
      { sourceStartUs: -1 },
      { intervals: [hello, hello] },
      { intervals: [{ ...idle, reviewed: "yes" }] },
    ])
      expect(() => resume({ ...saved, ...change }, s.media, s.permission)).toThrow();
  });
});
