import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Curves } from "./Curves";
import { models, seeds } from "./study";

afterEach(cleanup);

test("the cursor starts on the first saved checkpoint and compares the same epoch across runs", () => {
  const onSeed = vi.fn();
  render(<Curves models={models.slice(0, 2)} seed={42} onSeed={onSeed} />);
  const slider = screen.getByRole("slider", { name: "Inspect epoch" });
  expect(slider.getAttribute("aria-valuetext")).toContain("Epoch 19 of 27");
  expect(screen.getByText("96.54%")).toBeTruthy();
  expect(screen.getByText("94.38%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Loss" }));
  expect(screen.getByText("0.1229")).toBeTruthy();
  expect(screen.getByText("0.1614")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Seed" }), { target: { value: "44" } });
  expect(onSeed).toHaveBeenCalledWith(44);
});

test("unequal run lengths never extend shorter curves or leave an out-of-bounds cursor", () => {
  const props = { seed: 42, onSeed: vi.fn() };
  const { rerender } = render(<Curves models={models.slice(0, 2)} {...props} />);
  const slider = screen.getByRole("slider");
  fireEvent.change(slider, { target: { value: "27" } });
  expect(screen.getByText("Run ended")).toBeTruthy();
  rerender(<Curves models={models.slice(1, 2)} {...props} />);
  expect(slider.getAttribute("aria-valuetext")).toContain("Epoch 21 of 21");
  expect(screen.queryByText("Run ended")).toBeNull();
});

test("zoom preserves the earliest checkpoint and keeps every series in bounds", () => {
  for (const seed of seeds) {
    for (const group of [models.slice(0, 4), models.slice(4)]) {
      const { container, unmount } = render(<Curves models={group} seed={seed} onSeed={vi.fn()} />);
      const slider = screen.getByRole("slider");
      fireEvent.change(slider, { target: { value: "1" } });
      fireEvent.click(screen.getByRole("button", { name: "Zoom from epoch 4" }));
      expect(slider.getAttribute("aria-valuetext")).toContain("Epoch 4 of");
      for (const metric of ["Accuracy", "Loss"]) {
        fireEvent.click(screen.getByRole("button", { name: metric }));
        const lines = [...container.querySelectorAll("polyline")];
        expect(lines).toHaveLength(group.length * 2);
        for (const line of lines) {
          const points = line.getAttribute("points")?.split(/[ ,]/).map(Number) ?? [];
          expect(Math.min(...points)).toBeGreaterThanOrEqual(0);
          expect(Math.max(...points)).toBeLessThanOrEqual(100);
        }
      }
      unmount();
    }
  }
});
