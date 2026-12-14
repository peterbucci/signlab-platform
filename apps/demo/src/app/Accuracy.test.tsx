import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { actionMs, prepareMs } from "../accuracy/guidedTest";
import { DiagnosticCapture } from "../accuracy/diagnosticCapture";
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
      if (action === "New test") expect(screen.getByRole("checkbox")).not.toBeChecked();
    },
  );

  it("requires camera readiness and drops an interrupted prompt on stream loss", () => {
    vi.useFakeTimers();
    const { rerender } = render(screenUnderTest());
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
