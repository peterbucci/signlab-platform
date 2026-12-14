import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";

import type { ReviewAttempt, ReviewFrame } from "../accuracy/attemptReview";
import { AttemptReview } from "./AttemptReview";

const frame: ReviewFrame = {
  seq: 10,
  timeUs: 333333,
  gapUs: 33333,
  xyz: new Float32Array(63).fill(0.25),
  motion: 0.0034,
  state: "recording",
  retained: true,
  cooldown: false,
  markers: ["Clip start"],
};

const attempt: ReviewAttempt = {
  number: 1,
  cue: "hello",
  first: 9,
  last: 21,
  truncated: false,
  issues: [],
  frames: [
    { ...frame, seq: 8, timeUs: 266666, state: "arming", retained: false, markers: ["Arming"] },
    frame,
    {
      ...frame,
      seq: 22,
      timeUs: 733333,
      gapUs: 100001,
      state: "inactive",
      xyz: null,
      motion: null,
      retained: false,
      markers: ["Reset after gap"],
    },
  ],
  clips: [
    {
      first: 10,
      last: 19,
      finalized: 20,
      count: 10,
      status: "presented",
      inPrompt: true,
      predictions: [
        { modelId: "desktop-dense", label: "no", score: 0.46, reason: "accepted_target" },
        { modelId: "desktop-tcn", label: "hello", score: 0.78, reason: "accepted_target" },
        { modelId: "desktop-lstm", label: null, score: null, reason: "too_short" },
      ],
    },
  ],
};

describe("attempt review", () => {
  it("starts paused review at the latest attempt and offers only a single download", () => {
    const latest = { ...attempt, number: 2, cue: "yes" as const, clips: [], frames: [] };
    render(<AttemptReview attempts={[attempt, latest]} />);
    const select = screen.getByRole("combobox", { name: "Attempt" });
    const previous = screen.getByRole("button", { name: "Previous attempt" });
    const next = screen.getByRole("button", { name: "Next attempt" });
    expect(select).toHaveDisplayValue(/2.*Yes.*Missed/);
    expect(screen.getByRole("button", { name: "Download attempt" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Download diagnostics" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard diagnostics" })).toBeNull();
    expect(next).toBeDisabled();
    fireEvent.click(previous);
    expect(previous).toBeDisabled();
    expect(select).toHaveDisplayValue(/1.*Hello/);
    expect(screen.getByRole("slider")).toBeVisible();
    fireEvent.click(next);
    expect(select).toHaveDisplayValue(/2.*Yes/);
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("links the frame, hand, motion, coordinates and clip results", () => {
    render(<AttemptReview attempts={[attempt]} discard={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Download diagnostics" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Download attempt" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "Attempt" })).toHaveDisplayValue(
      /Hello.*Mixed results/,
    );
    const slider = screen.getByRole("slider", { name: "Review frame" });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Frame 10"));
    expect(screen.getByText("0.003400")).toBeVisible();
    expect(screen.getByText("333.3 ms")).toBeVisible();
    expect(screen.getByText("33.3 ms")).toBeVisible();
    const hand = screen.getByRole("img", { name: /Mirrored hand/ });
    expect(hand.querySelectorAll("circle")).toHaveLength(21);
    expect(hand.querySelector("circle")).toHaveAttribute("cx", "480");
    fireEvent.click(screen.getByText(/Hand landmarks/));
    const table = within(screen.getByRole("table", { name: "Hand landmarks" }));
    expect(table.getAllByRole("row")).toHaveLength(22);
    expect(table.getAllByText("0.25000")).toHaveLength(63);
    expect(screen.getByText(/10 retained/)).toHaveTextContent(/Finalized at frame 20/);
    expect(screen.getByText(/46.0%/)).toHaveTextContent(/Wrong label/);
    expect(screen.getByText(/78.0%/)).toHaveTextContent(/Correct/);
    expect(screen.getByText("too short")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next frame" }));
    expect(screen.getByText("No hand in view")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/After prompt/)).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Jump to event" }), {
      target: { value: 0 },
    });
    expect(screen.getByText(/Before prompt/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Previous frame" })).toBeDisabled();
    fireEvent.change(slider, { target: { value: 2 } });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Reset after gap"));
  });

  it("switches to missed and no-sign prompts, discloses exclusions and supports discard", () => {
    const discard = vi.fn();
    const clip = attempt.clips[0]!;
    const outside = { ...attempt, clips: [{ ...clip, inPrompt: false }] };
    const missed = {
      ...attempt,
      frames: [],
      clips: [],
      truncated: true,
      issues: ["Unknown cause."],
    };
    const unpresented = { ...attempt, clips: [{ ...clip, status: "unpresented" as const }] };
    render(
      <AttemptReview
        attempts={[outside, missed, unpresented, { ...attempt, cue: "movement" }]}
        discard={discard}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Attempt" });
    expect(select).toHaveDisplayValue(/Missed/);
    expect(screen.getByText(/excluded/)).toBeVisible();
    fireEvent.change(select, { target: { value: 1 } });
    expect(screen.getByText(/buffer reached its limit/)).toBeVisible();
    expect(screen.getByText(/No processed frames/)).toBeVisible();
    expect(screen.getByText("Unknown cause.")).toBeVisible();
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.change(select, { target: { value: 2 } });
    expect(select).toHaveDisplayValue(/Missed/);
    expect(screen.getByText(/unpresented/)).toBeVisible();
    fireEvent.change(select, { target: { value: 3 } });
    expect(select).toHaveDisplayValue(/Move naturally.*False activation/);
    fireEvent.click(screen.getByRole("button", { name: "Discard diagnostics" }));
    expect(discard).toHaveBeenCalledOnce();
  });

  it("identifies extra predictions per model when a classifier abstained first", () => {
    const first = attempt.clips[0]!;
    const next = {
      ...first,
      first: 21,
      last: 30,
      finalized: 30,
      predictions: first.predictions.map((p) => ({
        ...p,
        label: "hello" as const,
        score: 0.93,
        reason: "accepted_target",
      })),
    };
    render(<AttemptReview attempts={[{ ...attempt, clips: [first, next] }]} discard={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Attempt" })).toHaveDisplayValue(/extras/);
    expect(screen.getAllByText(/Extra prediction/)).toHaveLength(2);
    expect(screen.getByText(/93.0%.*Correct/)).toBeVisible();
  });

  it("keeps review controls and data tables accessible", async () => {
    const { container } = render(
      <main>
        <h1>Results</h1>
        <AttemptReview attempts={[attempt]} discard={vi.fn()} />
      </main>,
    );
    fireEvent.click(screen.getByText(/Hand landmarks/));
    const { violations } = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});
