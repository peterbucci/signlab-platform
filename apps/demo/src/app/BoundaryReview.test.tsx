import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReviewAttempt } from "../accuracy/attemptReview";
import { ReviewInference } from "../accuracy/reviewInference";
import type { ReplayPrediction } from "../inference/replayInference";
import { AttemptReview } from "./AttemptReview";
import { useBoundaryReviews } from "./useBoundaryReviews";

const attempt: ReviewAttempt = {
  number: 7,
  cue: "hello",
  first: 22,
  last: 35,
  truncated: false,
  issues: ["At least one model predicted the wrong sign."],
  frames: Array.from({ length: 18 }, (_, i) => ({
    seq: 20 + i,
    timeUs: 400000 + i * 33000,
    gapUs: 33000,
    xyz: new Float32Array(63).fill(i / 20),
    motion: 0.003,
    state: "recording",
    retained: i >= 4 && i <= 13,
    cooldown: false,
    markers: i === 4 ? ["Clip start"] : [],
  })),
  clips: [
    {
      first: 24,
      last: 33,
      finalized: 34,
      count: 10,
      inPrompt: true,
      status: "presented",
      predictions: [
        { modelId: "desktop-dense", label: "no", score: 0.65, reason: "accepted_target" },
      ],
    },
  ],
};
const missed: ReviewAttempt = {
  ...attempt,
  number: 9,
  clips: [],
  issues: [],
  frames: attempt.frames.map((f) => ({ ...f, retained: false, markers: [] })),
};
const predictions: ReplayPrediction[] = [
  { modelId: "desktop-dense", label: "hello", score: 0.9, inferenceMs: 1 },
];

function renderBlind(attempts: ReviewAttempt[]) {
  function Harness() {
    const reviews = useBoundaryReviews();
    return reviews.blinded ? (
      <AttemptReview attempts={attempts} reviews={reviews} discard={reviews.clear} />
    ) : (
      <button onClick={() => reviews.setBlinded(true)}>Begin blind test</button>
    );
  }
  const view = render(<Harness />);
  click("Begin blind test");
  return view;
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const slider = () => screen.getByRole("slider", { name: "Review frame" });
function move(value: number, key?: string) {
  fireEvent.change(slider(), { target: { value } });
  if (key) fireEvent.keyDown(slider(), { key });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("manual gesture boundaries", () => {
  it("hides results through the first save and preserves that comparison across edits and navigation", async () => {
    const predict = vi
      .spyOn(ReviewInference.prototype, "predict")
      .mockResolvedValueOnce(predictions)
      .mockResolvedValueOnce([{ ...predictions[0]!, label: "yes", score: 0.8 }]);
    const before = JSON.stringify(attempt);
    const { container } = renderBlind([attempt, missed]);
    expect(container).not.toHaveTextContent(
      /Missed|Wrong|wrong sign|65.0%|Clip start|Retained|Download attempt|Download diagnostics/,
    );
    expect(slider()).toHaveValue("2");
    move(1, "i");
    move(16, "O");
    click("Save and compare");
    expect(await screen.findByRole("heading", { name: "First blind review" })).toBeVisible();
    const [frames] = predict.mock.calls[0]!;
    expect(frames.map((f) => f.seq)).toEqual(attempt.frames.slice(1, 17).map((f) => f.seq));
    expect(frames[0]).toEqual({
      seq: 21,
      timeUs: 433000,
      xyz: Array.from(attempt.frames[1]!.xyz!),
    });
    expect(container).toHaveTextContent("wrong sign");
    expect(container).not.toHaveTextContent(/Missed|Download attempt|Download diagnostics/);
    click("Reset range");
    expect(slider()).toHaveValue("4");
    click("Rescore selection");
    expect(await screen.findByRole("heading", { name: "Exploratory edit" })).toBeVisible();
    expect(predict.mock.calls[1]![0]).toHaveLength(10);
    click("Next attempt");
    expect(screen.queryByRole("region", { name: "Clip comparison" })).toBeNull();
    click("Previous attempt");
    const pair = within(screen.getByRole("region", { name: "Clip comparison" }));
    expect(pair.getByText(/First blind review saved at frames 21–36/)).toBeVisible();
    expect(pair.getByRole("row", { name: /Dense/ })).toHaveTextContent(
      /No 65.0%.*Hello 90.0%.*Yes 80.0%/,
    );
    click("Discard review");
    expect(screen.queryByRole("region", { name: "Clip comparison" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rescore selection" })).toBeEnabled();
    expect(JSON.stringify(attempt)).toBe(before);
  });

  it("rejects reversed or short ranges, then scores a missed gesture with no automatic clip", async () => {
    vi.spyOn(ReviewInference.prototype, "predict").mockResolvedValue(predictions);
    renderBlind([missed]);
    move(16, "i");
    expect(screen.getByRole("status")).toHaveTextContent("start must come before the end");
    move(7, "i");
    expect(screen.getByRole("status")).toHaveTextContent("Found 9");
    expect(screen.getByRole("button", { name: "Save and compare" })).toBeDisabled();
    move(16);
    click("Set end");
    click("Save and compare");
    expect(await screen.findByText("No automatic clip")).toBeVisible();
    expect(screen.getByRole("row", { name: /Dense/ })).toHaveTextContent(
      /Missed.*Hello 90.0%.*Match/,
    );
    expect(screen.getByRole("button", { name: "Download diagnostics" })).toBeEnabled();
  });

  it("keeps failed scores hidden and supports an explicit reveal even without frames", async () => {
    vi.spyOn(ReviewInference.prototype, "predict").mockRejectedValue(new Error("worker"));
    renderBlind([attempt, { ...missed, frames: [] }]);
    click("Save and compare");
    expect(await screen.findByText(/Scoring unavailable/)).toBeVisible();
    expect(screen.queryByText(/wrong sign/)).toBeNull();
    click("Reveal original without saving");
    expect(screen.getByRole("button", { name: "Rescore selection" })).toBeEnabled();
    click("Next attempt");
    expect(screen.getByText(/No processed frames/)).toBeVisible();
    click("Reveal original without saving");
    expect(screen.getByRole("button", { name: "Download attempt" })).toBeEnabled();
  });

  it("cancels an unfinished score on navigation or unmount and ignores late replies", async () => {
    let resolve!: (value: ReplayPrediction[]) => void;
    const reply = new Promise<ReplayPrediction[]>((done) => {
      resolve = done;
    });
    const predict = vi
      .spyOn(ReviewInference.prototype, "predict")
      .mockReturnValueOnce(reply)
      .mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderBlind([attempt, missed]);
    click("Save and compare");
    expect(screen.getByRole("button", { name: "Set start" })).toBeDisabled();
    click("Next attempt");
    expect(predict.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => {
      resolve(predictions);
      await reply;
    });
    click("Previous attempt");
    expect(screen.queryByRole("region", { name: "Clip comparison" })).toBeNull();
    click("Save and compare");
    unmount();
    expect(predict.mock.calls[1]![1].aborted).toBe(true);
  });
});
