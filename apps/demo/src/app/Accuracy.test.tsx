import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { actionMs, finishMs, GuidedTest, prepareMs } from "../accuracy/guidedTest";
import { DiagnosticCapture } from "../accuracy/diagnosticCapture";
import { ReviewInference } from "../accuracy/reviewInference";
import { App } from "./App";

const demo = vi.hoisted(() => ({
  camera: { status: "idle", message: "Camera is off." },
  canStart: true,
  start: vi.fn(),
  stop: vi.fn(),
  snapshot: { diagnostics: { processedFrames: 0 } },
}));
vi.mock("./useLiveDemo", () => ({ useLiveDemo: () => demo }));
vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  installedModels: ["desktop-dense", "desktop-tcn", "desktop-lstm"],
}));

function screenUnderTest() {
  return (
    <MemoryRouter initialEntries={["/accuracy"]}>
      <App />
    </MemoryRouter>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  demo.camera.status = "idle";
  demo.snapshot.diagnostics.processedFrames = 0;
});

describe("guided accuracy screen", () => {
  it.each(["Discard diagnostics", "New test", "pagehide", "unmount"])(
    "releases opted-in review data on %s",
    (action) => {
      vi.useFakeTimers();
      demo.camera.status = "active";
      demo.snapshot.diagnostics.processedFrames = 1;
      const finished = vi.spyOn(DiagnosticCapture.prototype, "finish");
      const { unmount } = render(screenUnderTest());
      const review = screen.getByRole("checkbox", { name: "Review gestures after the test" });
      expect(review).not.toBeChecked();
      fireEvent.click(review);
      fireEvent.click(screen.getByRole("button", { name: "Begin test" }));
      act(() => {
        vi.advanceTimersByTime(prepareMs);
      });
      act(() => {
        vi.advanceTimersByTime(actionMs);
      });
      expect(screen.queryByRole("region", { name: "Attempt review" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "End test" }));
      const capture = finished.mock.instances[0];
      if (!(capture instanceof DiagnosticCapture)) throw new Error("Missing review session");
      expect(capture.attempts).toHaveLength(1);
      expect(screen.getByRole("region", { name: "Attempt review" })).toBeVisible();
      if (action === "unmount") unmount();
      else if (action === "pagehide") fireEvent(window, new Event("pagehide"));
      else fireEvent.click(screen.getByRole("button", { name: action }));
      expect(capture.attempts).toHaveLength(0);
      expect(screen.queryByRole("region", { name: "Attempt review" })).toBeNull();
      if (action === "Discard diagnostics")
        expect(screen.getByRole("table", { name: "Model accuracy" })).toBeVisible();
      if (action === "New test")
        expect(
          screen.getByRole("checkbox", { name: "Review gestures after the test" }),
        ).not.toBeChecked();
    },
  );

  it("keeps manual attempts and the summary blind until the user reveals results", () => {
    vi.useFakeTimers();
    demo.camera.status = "active";
    demo.snapshot.diagnostics.processedFrames = 1;
    const finished = vi.spyOn(DiagnosticCapture.prototype, "finish");
    render(screenUnderTest());
    const blind = screen.getByRole("checkbox", { name: "Hide predictions until review" });
    expect(blind).not.toBeChecked();
    fireEvent.click(blind);
    const review = screen.getByRole("checkbox", { name: "Review gestures after the test" });
    expect(review).toBeChecked();
    expect(review).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Advance automatically" }));
    fireEvent.click(screen.getByRole("button", { name: "Begin test" }));

    function expectBlindReview() {
      expect(screen.getByRole("heading", { name: "Blind review" })).toBeVisible();
      expect(screen.queryAllByRole("tab", { name: /Current sign|Last prediction/ })).toHaveLength(
        0,
      );
      expect(screen.queryAllByRole("button", { name: /^Download/ })).toHaveLength(0);
      expect(screen.queryAllByText(/Missed|No finalized clip/)).toHaveLength(0);
    }

    for (let i = 0; i < 2; i++) {
      if (i) fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      for (const ms of [prepareMs, actionMs, finishMs]) {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
        expectBlindReview();
      }
      expect(screen.getByRole("combobox", { name: "Attempt" })).toHaveDisplayValue(/Hidden/);
    }
    fireEvent.click(screen.getByRole("button", { name: "End test" }));
    expectBlindReview();
    expect(screen.queryByRole("region", { name: "Error Analysis" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Model accuracy" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Correct by sign" })).toBeNull();
    const capture = finished.mock.instances[0];
    if (!(capture instanceof DiagnosticCapture)) throw new Error("Missing review session");
    expect(capture.attempts).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Reveal all results" }));
    expect(screen.getByRole("region", { name: "Error Analysis" })).toBeVisible();
    expect(screen.getByRole("table", { name: "Model accuracy" })).toBeVisible();
    expect(screen.getByRole("table", { name: "Correct by sign" })).toBeVisible();
    expect(screen.getAllByRole("option", { name: /Missed/ })).toHaveLength(2);
    for (const name of ["Download summary", "Download diagnostics", "Download attempt"]) {
      expect(screen.getByRole("button", { name })).toBeVisible();
    }

    const dispose = vi.spyOn(ReviewInference.prototype, "dispose");
    fireEvent.click(screen.getByRole("button", { name: "Discard diagnostics" }));
    expect(dispose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("region", { name: "Error Analysis" })).toBeNull();
    expect(capture.attempts).toHaveLength(0);
    expect(screen.queryByRole("region", { name: "Attempt review" })).toBeNull();
    expect(screen.getByRole("table", { name: "Model accuracy" })).toBeVisible();
  });

  it("waits for Continue, keeps all attempts and resumes at the next unseen prompt", () => {
    vi.useFakeTimers();
    demo.camera.status = "active";
    demo.snapshot.diagnostics.processedFrames = 1;
    render(screenUnderTest());
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    const automatic = screen.getByRole("checkbox", { name: "Advance automatically" });
    const review = screen.getByRole("checkbox", { name: "Review gestures after the test" });
    expect(automatic).toBeChecked();
    fireEvent.click(automatic);
    expect(review).toBeChecked();
    expect(review).toBeDisabled();
    fireEvent.click(automatic);
    expect(review).not.toBeChecked();
    fireEvent.click(automatic);
    fireEvent.click(screen.getByRole("button", { name: "Begin test" }));
    fireEvent.click(screen.getByRole("tab", { name: "Current sign" }));
    for (let i = 0; i < 2; i++) {
      expect(screen.getByTestId("cue")).toHaveTextContent("Get ready");
      advance(prepareMs);
      expect(screen.getByTestId("cue")).toHaveTextContent("Sign now");
      advance(actionMs);
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
      advance(finishMs);
      advance(60_000);
      expect(screen.getAllByText("Missed")).toHaveLength(3);
      expect(screen.getByRole("combobox", { name: "Attempt" })).toHaveValue(String(i));
      expect(screen.queryByRole("button", { name: "Download diagnostics" })).toBeNull();
      if (i === 1) fireEvent.click(screen.getByRole("button", { name: "Previous attempt" }));
      expect(screen.getByRole("combobox", { name: "Attempt" })).toHaveValue("0");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(screen.queryByRole("region", { name: "Attempt review" })).toBeNull();
      expect(screen.getAllByText("Waiting")).toHaveLength(3);
    }
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "2");
    fireEvent.click(screen.getByRole("button", { name: "End test" }));
    expect(screen.getByText(/2 of 50 signs/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download diagnostics" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Attempt" }).children).toHaveLength(2);
  });

  it("changes pace without restarting preparation, scoring or settling timers", () => {
    vi.useFakeTimers();
    demo.camera.status = "active";
    demo.snapshot.diagnostics.processedFrames = 1;
    const open = vi.spyOn(GuidedTest.prototype, "open");
    const begin = vi.spyOn(DiagnosticCapture.prototype, "begin");
    render(screenUnderTest());
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    fireEvent.click(screen.getByRole("button", { name: "Begin test" }));
    const toggle = screen.getByRole("checkbox", { name: "Advance automatically" });
    advance(prepareMs - 100);
    fireEvent.click(toggle);
    advance(100);
    expect(screen.getByTestId("cue")).toHaveTextContent("Sign now");
    advance(actionMs - 100);
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    advance(100);
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1");
    advance(finishMs - 100);
    fireEvent.click(toggle);
    advance(100);
    expect(screen.getByTestId("cue")).toHaveTextContent("Get ready");
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    advance(prepareMs);
    fireEvent.click(toggle);
    advance(actionMs);
    advance(finishMs);
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible();
    expect(begin).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Attempt review" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Review remaining prompts" }));
    fireEvent.click(toggle);
    expect(begin).toHaveBeenCalledOnce();
    expect(screen.getByTestId("cue")).toHaveTextContent("Get ready");
    advance(prepareMs);
    advance(actionMs);
    advance(prepareMs);
    fireEvent.click(toggle);
    advance(actionMs);
    advance(finishMs);
    expect(open).toHaveBeenCalledTimes(4);
    const select = screen.getByRole("combobox", { name: "Attempt" });
    expect(select.children).toHaveLength(2);
    expect(select).toHaveDisplayValue(/^4 /);
    fireEvent.click(screen.getByRole("button", { name: "Previous attempt" }));
    expect(select).toHaveDisplayValue(/^3 /);
    fireEvent.click(screen.getByRole("button", { name: "End test" }));
    expect(screen.getByText(/4 of 50 signs/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Attempt" }).children).toHaveLength(2);
  });

  it("pauses on every control and finishes with exactly 60 reviewed prompts", () => {
    vi.useFakeTimers();
    demo.camera.status = "active";
    demo.snapshot.diagnostics.processedFrames = 1;
    render(screenUnderTest());
    fireEvent.click(screen.getByRole("checkbox", { name: "Advance automatically" }));
    fireEvent.click(screen.getByRole("button", { name: "Begin test" }));
    fireEvent.click(screen.getByRole("tab", { name: "Current sign" }));
    for (let prompt = 1; prompt <= 60; prompt++) {
      for (const ms of [prepareMs, actionMs, finishMs]) {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      }
      if (prompt % 6 === 0) expect(screen.getAllByText("Quiet")).toHaveLength(3);
      if (prompt < 60) fireEvent.click(screen.getByText("Continue"));
    }
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "60");
    expect(screen.queryByText("Continue")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View results" }));
    expect(demo.stop).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "Test complete" })).toBeVisible();
    expect(screen.getByText(/50 of 50 signs .* 10 of 10 no-sign checks/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Attempt" }).children).toHaveLength(60);
  });

  it("requires camera readiness and drops an interrupted prompt on stream loss", () => {
    vi.useFakeTimers();
    const { rerender } = render(screenUnderTest());
    expect(screen.getByRole("heading", { name: "Guided Recognition Test" })).toBeVisible();
    const begin = screen.getByRole("button", { name: "Begin test" });
    expect(begin).toBeDisabled();
    expect(demo.start).not.toHaveBeenCalled();
    demo.camera.status = "active";
    rerender(screenUnderTest());
    expect(begin).toBeDisabled();
    demo.snapshot.diagnostics.processedFrames = 1;
    rerender(screenUnderTest());
    fireEvent.click(begin);
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    advance(prepareMs);
    expect(screen.getByTestId("cue")).toHaveTextContent("Sign now");
    advance(actionMs);
    advance(prepareMs);
    demo.camera.status = "interrupted";
    rerender(screenUnderTest());
    advance(0);
    expect(demo.stop).toHaveBeenCalledOnce();
    expect(screen.getByText(/1 of 50 signs/)).toBeVisible();
    const table = within(screen.getByRole("table", { name: "Model accuracy" }));
    expect(table.getAllByText("0%")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "New test" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(demo.start).not.toHaveBeenCalled();
  });

  it("exposes the new navigation, instructions and partial summary to assistive technology", async () => {
    const { container, rerender } = render(screenUnderTest());
    const check = async () => {
      const results = await axe.run(container, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] },
        rules: { "color-contrast": { enabled: false }, "link-in-text-block": { enabled: false } },
      });
      expect(results.violations.map((v) => v.id)).toEqual([]);
    };
    await check();
    demo.camera.status = "active";
    demo.snapshot.diagnostics.processedFrames = 1;
    rerender(screenUnderTest());
    fireEvent.click(screen.getByRole("button", { name: "Begin test" }));
    await check();
    fireEvent.click(screen.getByRole("button", { name: "End test" }));
    expect(screen.getByRole("heading", { name: "Partial results" })).toBeVisible();
    await check();
  });
});
