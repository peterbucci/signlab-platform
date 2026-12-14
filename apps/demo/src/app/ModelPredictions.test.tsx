import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import { ModelPredictions } from "./ModelPredictions";

vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  installedModels: ["desktop-dense", "desktop-tcn", "desktop-lstm"],
}));

const latest: CandidateInferenceResult = {
  type: "result",
  protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  requestId: 12,
  bundle: { id: "desktop-dense", version: "1" },
  backend: "wasm",
  decision: { kind: "target", label: "please", confidence: 0.78 },
  reason: "accepted_target",
  rankedScores: [],
  timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 1, totalMs: 4 },
  comparisons: [
    {
      modelId: "desktop-tcn",
      decision: { kind: "target", label: "thank_you", confidence: 0.92 },
      reason: "accepted_target",
    },
    { modelId: "desktop-lstm", decision: { kind: "abstain" }, reason: "below_threshold" },
  ],
};
const first = { "desktop-dense": "thank_you", "desktop-tcn": "yes" } as const;

function selectCurrent() {
  fireEvent.click(screen.getByRole("tab", { name: "Current sign" }));
  return within(screen.getByRole("tabpanel", { name: "Current sign" }));
}

describe("accuracy model predictions", () => {
  it("separates the latest result from each model's first scored sign", () => {
    const { rerender } = render(
      <ModelPredictions result={latest} cue="thank_you" phase="active" first={first} />,
    );
    const last = screen.getByRole("tab", { name: "Last prediction", selected: true });
    const live = screen.getByRole("tabpanel", { name: "Last prediction" });
    expect(live).toHaveTextContent("Dense + Attention #459Please");
    expect(live).toHaveTextContent("TCN #439Thank you");
    const current = selectCurrent();
    expect(live).not.toBeVisible();
    expect(current.getByText("Match").parentElement).toHaveTextContent("Thank you");
    expect(current.getByText("Wrong").parentElement).toHaveTextContent("Yes");
    expect(current.getByText("Waiting")).toBeVisible();
    expect(current.queryByText("Please")).toBeNull();

    rerender(<ModelPredictions result={latest} cue="thank_you" phase="paused" first={first} />);
    expect(current.getByText("Missed")).toBeVisible();
    rerender(<ModelPredictions result={latest} cue="hello" phase="preparing" first={first} />);
    expect(current.getAllByText("Waiting")).toHaveLength(3);
    rerender(<ModelPredictions result={latest} cue="hello" phase="active" first={{}} />);
    expect(current.getAllByText("Waiting")).toHaveLength(3);
    fireEvent.click(last);
    expect(live).toHaveTextContent("Dense + Attention #459Please");
  });

  it.each(["idle", "movement"] as const)(
    "shows false activations and quiet models for %s",
    (cue) => {
      const { rerender } = render(
        <ModelPredictions result={latest} cue={cue} phase="settling" first={first} />,
      );
      const current = selectCurrent();
      expect(current.getByText("Waiting")).toBeVisible();
      rerender(<ModelPredictions result={latest} cue={cue} phase="paused" first={first} />);
      expect(current.getAllByText("False activation")).toHaveLength(2);
      expect(current.getByText("Quiet")).toBeVisible();
      expect(current.queryByText("Missed")).toBeNull();
    },
  );

  it("supports a single keyboard tab stop, arrow wraparound and Home/End", () => {
    render(<ModelPredictions result={null} cue={undefined} phase="setup" first={{}} />);
    const last = screen.getByRole("tab", { name: "Last prediction" });
    const current = screen.getByRole("tab", { name: "Current sign" });
    expect(current.tabIndex).toBe(-1);
    last.focus();
    fireEvent.keyDown(last, { key: "ArrowLeft" });
    expect(current).toHaveFocus();
    expect(current.tabIndex).toBe(0);
    expect(last.tabIndex).toBe(-1);
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Current sign");
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "End" });
    expect(current).toHaveFocus();
    fireEvent.keyDown(current, { key: "Home" });
    expect(last).toHaveFocus();
  });
});
