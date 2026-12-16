import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";

import type { ReviewAttempt, ReviewClip } from "../accuracy/attemptReview";
import type { ScoredReview } from "../accuracy/boundaryReview";
import { reviewIdentity } from "../accuracy/reviewIdentity";
import { ClipComparison } from "./ClipComparison";

const clip: ReviewClip = {
  first: 14,
  last: 32,
  count: 10,
  finalized: 32,
  inPrompt: true,
  status: "presented",
  predictions: [
    { modelId: "desktop-tcn", label: "hello", score: 0.7, reason: "accepted_target" },
    { modelId: "desktop-dense", label: "no", score: 0.65, reason: "accepted_target" },
  ],
};
const attempt: ReviewAttempt = {
  number: 2,
  cue: "hello",
  first: 10,
  last: 34,
  truncated: false,
  issues: [],
  frames: Array.from({ length: 13 }, (_, i) => ({
    seq: 10 + i * 2,
    timeUs: 1_000_000 + i * 50_000,
    gapUs: 50_000,
    xyz: new Float32Array(63).fill(i / 16),
    motion: 0.004,
    state: "recording",
    retained: i >= 2 && i <= 11,
    cooldown: false,
    markers: [],
  })),
  clips: [
    { ...clip, inPrompt: false },
    { ...clip, status: "unpresented" },
    clip,
    { ...clip, predictions: [] },
  ],
};

const review: ScoredReview = {
  identity: reviewIdentity(attempt, ["desktop-dense", "desktop-tcn"]),
  bounds: { start: 0, end: 12 },
  count: 13,
  predictions: [
    { modelId: "desktop-dense", label: "hello", score: 0.9, inferenceMs: 1 },
    { modelId: "desktop-tcn", label: "yes", score: 0.6, inferenceMs: 1 },
  ],
  blinded: true,
};

describe("clip comparison", () => {
  it("shows first presented scores by model and scrubs both clips at the same source frame", () => {
    render(<ClipComparison attempt={attempt} review={review} />);
    expect(screen.getByText(/10 samples.*1100.0.*1550.0 ms/)).toBeVisible();
    expect(screen.getByText(/13 samples.*1000.0.*1600.0 ms/)).toBeVisible();
    expect(screen.getByText("Before start")).toBeVisible();
    expect(screen.getAllByRole("img")).toHaveLength(1);
    const dense = screen.getByRole("row", { name: /Dense/ });
    expect(dense).toHaveTextContent(/No 65.0%.*Wrong.*Hello 90.0%.*Match/);
    expect(screen.getByRole("row", { name: /TCN/ })).toHaveTextContent(
      /Hello 70.0%.*Match.*Yes 60.0%.*Wrong/,
    );
    const slider = screen.getByRole("slider", { name: "Compare frames" });
    fireEvent.change(slider, { target: { value: "4" } });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Frame 18"));
    const hands = screen.getAllByRole("img");
    expect(hands).toHaveLength(2);
    for (const hand of hands) expect(hand.querySelector("circle")).toHaveAttribute("cx", "480");
    fireEvent.change(slider, { target: { value: "12" } });
    expect(screen.getByText("After end")).toBeVisible();
  });

  it("does not substitute excluded, unpresented or incomplete clips for a missing original", () => {
    const { rerender } = render(
      <ClipComparison attempt={{ ...attempt, clips: attempt.clips.slice(0, 2) }} review={review} />,
    );
    expect(screen.getByText("No automatic clip")).toBeVisible();
    expect(screen.getAllByText("Missed")).toHaveLength(2);
    rerender(
      <ClipComparison attempt={{ ...attempt, clips: [{ ...clip, count: 11 }] }} review={review} />,
    );
    expect(screen.getByText("Incomplete automatic clip")).toBeVisible();
    expect(screen.getByText("No")).toBeVisible();
  });

  it("does not count a forced label as an extra false activation during a control", () => {
    render(<ClipComparison attempt={{ ...attempt, cue: "idle" }} review={review} />);
    expect(screen.getAllByText("False activation")).toHaveLength(2);
    expect(screen.getAllByText("Forced label")).toHaveLength(2);
  });

  it("separates later edits from the first blind result", () => {
    const edit: ScoredReview = {
      ...review,
      blinded: false,
      bounds: { start: 2, end: 11 },
      count: 10,
      predictions: review.predictions.map((p) => ({ ...p, label: "please" })),
    };
    render(<ClipComparison attempt={attempt} review={edit} first={review} />);
    expect(screen.getByRole("heading", { name: "Exploratory edit" })).toBeVisible();
    expect(screen.getByText(/First blind review saved at frames 10.34/)).toBeVisible();
    const cells = within(screen.getByRole("row", { name: /Dense/ })).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent(/No.*Wrong/);
    expect(cells[1]).toHaveTextContent(/Hello.*Match/);
    expect(cells[2]).toHaveTextContent(/Please.*Wrong/);
  });

  it("honors source timing and stops playback on scrubbing and unmount", async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<ClipComparison attempt={attempt} review={review} />);
      const slider = screen.getByRole("slider");
      const play = screen.getByRole("button", { name: "Play comparison" });
      fireEvent.click(play);
      await act(() => vi.advanceTimersByTimeAsync(49));
      expect(slider).toHaveValue("0");
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(slider).toHaveValue("1");
      fireEvent.change(slider, { target: { value: "12" } });
      expect(play).toHaveAccessibleName("Play comparison");
      fireEvent.click(play);
      expect(slider).toHaveValue("0");
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the playback controls and score table accessible", async () => {
    const { container } = render(
      <main>
        <h1>Accuracy</h1>
        <h2>Review</h2>
        <ClipComparison attempt={attempt} review={review} />
      </main>,
    );
    const { violations } = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});
