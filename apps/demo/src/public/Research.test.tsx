import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { VisitorApp } from "./VisitorApp";
import { compare, summarize } from "./study";

// Use small, deliberately different scores to expose swapped cohorts and stale controls.
vi.mock("../../resources/public-study-v1.json", () => ({
  default: {
    clipsByLabel: { matched: [100], full: [101] },
    seeds: [1, 2, 3],
    rows: ["Dense + Attention", "Mamba", "CNN + Transformer"].flatMap((model, i) =>
      ["Hand only", "Image path", "Shoulder path"].map((input, j) => ({
        model,
        input,
        parameters: 1000 + i,
        checkpointBytes: 1024 * (j + 1),
        medianMs: i + 1,
        p95Ms: 10 + j,
        matched: { correct: [90 + i, 91 + i, 92 + i], missing: 0 },
        full: { correct: [90 + i, 91 + i, 92 + i], missing: j === 2 ? 3 : 0 },
      })),
    ),
  },
}));

function visit(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <VisitorApp />
    </MemoryRouter>,
  );
  return within(screen.getByRole("region", { name: "Study comparison" }));
}

describe("public research", () => {
  it("uses the sample SD and all three runs, including unavailable inputs", () => {
    expect(summarize([90, 91, 92], 100).sd).toBeCloseTo(0.01, 8);
    const rows = compare("Mamba", "full");
    expect(rows[2]).toMatchObject({ label: "Shoulder path", total: 276, missing: 3, calls: 300 });
    expect(rows[2]?.mean).toBeCloseTo(276 / 303);
    expect(compare("Mamba", "matched")[2]?.calls).toBe(300);
    expect(compare("archive", "full")).toHaveLength(0);
  });

  it("carries the Overview choice through to Research", () => {
    const preview = visit("/");
    fireEvent.change(preview.getByRole("combobox"), { target: { value: "CNN + Transformer" } });
    expect(preview.getAllByText("93.00%")).toHaveLength(3);
    fireEvent.click(screen.getByRole("link", { name: "Explore the evidence" }));
    expect(screen.getByLabelText("Hold constant")).toHaveValue("CNN + Transformer");
  });

  it("compares within a cohort only and preserves focus when changing the denominator", () => {
    const chart = visit("/research?model=unknown");
    const fixed = chart.getByLabelText("Hold constant");
    expect(fixed).toHaveValue("Mamba");
    fireEvent.change(fixed, { target: { value: "Shoulder path" } });
    expect(chart.getByText("91.00%")).toBeVisible();
    const full = screen.getByRole("button", { name: "Full set" });
    full.focus();
    fireEvent.click(full);
    expect(full).toHaveFocus();
    expect(full).toHaveAttribute("aria-pressed", "true");
    expect(chart.getByText("90.10%")).toBeVisible();
    expect(screen.getAllByText(/3 missing inputs/)).toHaveLength(3);
    const measure = chart.getByLabelText("Measure");
    for (const [value, label] of [
      ["median", "3.00 ms"],
      ["p95", "12.00 ms"],
      ["parameters", "1,002"],
    ] as const) {
      fireEvent.change(measure, { target: { value } });
      expect(chart.getAllByText(label).length).toBeGreaterThan(0);
      expect(chart.getByText(/Same for both cohorts/)).toBeVisible();
    }
    expect(screen.getByText(/Independent evaluation · Unavailable/)).toBeVisible();
    expect(screen.getByText(/Live recognition · Unmeasured/)).toBeVisible();
  });
});
