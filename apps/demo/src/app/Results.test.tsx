import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../inference/candidateInferenceProtocol";
import type { LiveRecognitionSnapshot } from "../live/liveRecognitionSession";
import { Results } from "./Results";

function snapshot(requestId: number): LiveRecognitionSnapshot {
  return {
    phase: "result",
    failureCode: null,
    stableResult: {
      type: "result",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      requestId,
      bundle: { id: "synthetic", version: "1" },
      backend: "wasm",
      decision: { kind: "target", label: "thank_you", confidence: 0.95 },
      reason: "accepted_target",
      rankedScores: [],
      timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 1, totalMs: 4 },
    },
  };
}

function speech() {
  const local = { localService: true, lang: "en-US" };
  const api = {
    getVoices: vi.fn(() => [{ localService: false, lang: "en-US" }, local]),
    speak: vi.fn(),
    cancel: vi.fn(),
  };
  vi.stubGlobal("speechSynthesis", api);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  return api;
}

describe("recognition feedback", () => {
  it("keeps a live region for setup, empty, unavailable and recovery states", () => {
    const { rerender } = render(<Results snapshot={null} previewOnly={false} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(status).toHaveTextContent("No gesture yet");
    rerender(
      <Results
        snapshot={{ phase: "loading", stableResult: null, failureCode: null }}
        previewOnly={false}
      />,
    );
    expect(status).toHaveTextContent("Preparing recognition");
    rerender(<Results snapshot={null} previewOnly />);
    expect(status).toHaveTextContent("Preview only");
    rerender(
      <Results
        snapshot={{
          phase: "failed",
          stableResult: null,
          failureCode: "live.recognition.inference.stalled",
        }}
        previewOnly
      />,
    );
    expect(status).toHaveTextContent(/Retry setup/);
  });

  it("announces repeated signs once per request and keeps tracker updates silent", () => {
    const current = snapshot(7);
    const { rerender } = render(<Results snapshot={current} previewOnly={false} />);
    const status = screen.getByRole("status");
    const sign = screen.getByText("Thank you", { selector: "strong" });
    const reader = new MutationObserver(() => {});
    reader.observe(status, { childList: true, subtree: true, characterData: true });
    rerender(
      <Results
        snapshot={{
          ...current,
          phase: "watching",
          diagnostics: {
            detectorState: "not_ready",
            landmarkState: "waiting",
            detectedHands: 0,
            processedFrames: 45,
            droppedFrames: 3,
            backend: "wasm",
            bundle: null,
          },
        }}
        previewOnly={false}
      />,
    );
    expect(screen.getByTestId("processed-frames")).toHaveTextContent("45");
    expect(reader.takeRecords()).toHaveLength(0);
    rerender(<Results snapshot={snapshot(8)} previewOnly={false} />);
    expect(screen.getByRole("status")).toBe(status);
    expect(sign).not.toBeInTheDocument();
    expect(status).toHaveTextContent("Thank you");
    expect(reader.takeRecords().length).toBeGreaterThan(0);
    reader.disconnect();
  });

  it("reserves comparison rows while waiting without exposing checkpoint numbers", () => {
    render(
      <Results snapshot={null} previewOnly={false} comparing={["desktop-lstm", "desktop-tcn"]} />,
    );
    const group = screen.getByRole("group", { name: "Same gesture comparison" });
    expect(group).toHaveTextContent("LSTMWaitingTCNWaiting");
    expect(group).not.toHaveTextContent("#");
  });

  it("keeps the primary prediction and speech independent of the experimental result", () => {
    const api = speech();
    const current = snapshot(1);
    const paired: LiveRecognitionSnapshot = {
      ...current,
      stableResult: {
        ...current.stableResult!,
        bundle: { id: "desktop-dense", version: "1" },
        experimental: {
          decision: { kind: "target", label: "yes", confidence: 0.99 },
          reason: "accepted_target",
          rankedScores: [],
          inferenceMs: 2,
        },
      },
    };
    const { rerender } = render(
      <Results
        snapshot={snapshot(0)}
        previewOnly={false}
        comparing={["desktop-dense"]}
        experimental
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Speak recognized/ }));
    rerender(
      <Results snapshot={paired} previewOnly={false} comparing={["desktop-dense"]} experimental />,
    );
    const group = screen.getByRole("group", { name: "Same gesture comparison" });
    expect(group).toHaveTextContent("Dense + AttentionPrimaryThank you");
    expect(group).toHaveTextContent("Dense + Attention v2ExperimentalYes");
    expect(screen.getByRole("status")).toHaveTextContent("Thank you");
    expect(api.speak).toHaveBeenCalledOnce();
    expect(api.speak).toHaveBeenCalledWith(expect.objectContaining({ text: "Thank you" }));
    rerender(<Results snapshot={paired} previewOnly={false} />);
    expect(screen.queryByText("Experimental")).toBeNull();
  });

  it("explains incomplete desktop input and shows every comparison without changing the primary", () => {
    const current = snapshot(1);
    const mixed: LiveRecognitionSnapshot = {
      ...current,
      stableResult: {
        ...current.stableResult!,
        decision: { kind: "abstain" },
        reason: "multiple_hands",
        comparisons: [
          { modelId: "desktop-dense", decision: { kind: "abstain" }, reason: "multiple_hands" },
          {
            modelId: "desktop-lstm",
            decision: { kind: "target", label: "hello", confidence: 0.78 },
            reason: "accepted_target",
          },
          {
            modelId: "desktop-tcn",
            decision: { kind: "target", label: "no", confidence: 0.62 },
            reason: "accepted_target",
          },
        ],
      },
    };
    const { rerender } = render(<Results snapshot={mixed} previewOnly={false} />);
    expect(screen.getByText("Uncertain")).toBeVisible();
    expect(screen.getByText(/only one hand/)).toBeVisible();
    const comparison = screen.getByRole("group", { name: "Same gesture comparison" });
    expect(comparison).toHaveTextContent("Dense + AttentionUse one hand");
    expect(comparison).toHaveTextContent("LSTMHello");
    expect(comparison).toHaveTextContent("TCNNo");
    rerender(<Results snapshot={null} previewOnly={false} />);
    expect(screen.queryByRole("group", { name: "Same gesture comparison" })).toBeNull();
  });

  it("announces an interrupted sign and clears the retry prompt after recovery", () => {
    const { rerender } = render(
      <Results
        snapshot={{
          phase: "watching",
          stableResult: null,
          failureCode: "live.recognition.slow",
        }}
        previewOnly={false}
      />,
    );
    expect(screen.getByText(/repeat your sign/i)).toBeVisible();
    rerender(<Results snapshot={snapshot(0)} previewOnly={false} />);
    expect(screen.queryByText(/repeat your sign/i)).toBeNull();
  });

  it("speaks only new targets once with a local voice and cancels on stop", () => {
    const api = speech();
    const { rerender } = render(<Results snapshot={snapshot(0)} previewOnly={false} />);
    const toggle = screen.getByRole("checkbox", { name: /speak recognized signs/i });
    expect(toggle).not.toBeChecked();
    expect(api.getVoices).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(api.speak).not.toHaveBeenCalled();
    rerender(<Results snapshot={snapshot(1)} previewOnly={false} />);
    rerender(<Results snapshot={{ ...snapshot(1), phase: "watching" }} previewOnly={false} />);
    expect(api.speak).toHaveBeenCalledOnce();
    expect(api.speak).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Thank you",
        voice: { localService: true, lang: "en-US" },
      }),
    );
    rerender(<Results snapshot={null} previewOnly={false} />);
    expect(api.cancel).toHaveBeenCalledOnce();
    rerender(<Results snapshot={snapshot(0)} previewOnly={false} />);
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(api.speak).toHaveBeenCalledOnce();
  });

  it("refuses remote speech and never reads an abstention", () => {
    const api = speech();
    api.getVoices.mockReturnValueOnce([{ localService: false, lang: "en" }]);
    const { rerender } = render(<Results snapshot={snapshot(0)} previewOnly={false} />);
    const toggle = screen.getByRole("checkbox");
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/no local english voice/i)).toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    rerender(
      <Results
        snapshot={{
          ...snapshot(1),
          stableResult: {
            ...snapshot(1).stableResult!,
            decision: { kind: "abstain" },
            reason: "below_threshold",
          },
        }}
        previewOnly={false}
      />,
    );
    expect(api.speak).not.toHaveBeenCalled();
  });
});
