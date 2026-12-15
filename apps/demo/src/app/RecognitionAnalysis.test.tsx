import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";

import { pairedSession } from "../test/pairedSession";
import { RecognitionAnalysis } from "./RecognitionAnalysis";

describe("recognition analysis", () => {
  it("compares the same prompts and filters every model without losing exclusions", () => {
    render(<RecognitionAnalysis {...pairedSession()} />);
    const filter = screen.getByRole("combobox", { name: "Filter analysis by sign" });
    expect(screen.getByRole("status")).toHaveTextContent("4 of 10 prompts paired");
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(3);
    expect(cards[1]).toHaveTextContent(/TCN #439.*Automatic50%2 \/ 4.*Reviewed75%3 \/ 4/);
    expect(cards[1]).toHaveTextContent(/2 improved.*1 worsened.*1 unchanged/);
    fireEvent.change(filter, { target: { value: "hello" } });
    expect(screen.getByRole("status")).toHaveTextContent(/1 of 2 prompts paired.*1 excluded/);
    for (const card of cards) expect(card).toHaveTextContent(/Automatic0%.*Reviewed100%/);
    fireEvent.click(screen.getByText("All prompt outcomes and exclusions"));
    expect(screen.getByText(/fewer than 10 tracked frames/)).toBeVisible();
    fireEvent.change(filter, { target: { value: "please" } });
    expect(screen.getByText(/No eligible pairs/)).toBeVisible();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    expect(screen.getByText(/1 review was off.*1 no first blind score/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download analysis" })).toBeEnabled();
  });

  it("keeps controls separate and exposes counts and levels to assistive technology", async () => {
    const { container } = render(
      <main className="accuracy">
        <h1>Results</h1>
        <RecognitionAnalysis {...pairedSession()} />
      </main>,
    );
    for (const summary of container.querySelectorAll("summary")) fireEvent.click(summary);
    const controls = within(screen.getByRole("table", { name: "False activations" }));
    expect(controls.getByRole("columnheader", { name: /At rest.*4.01 s/ })).toBeVisible();
    expect(controls.getAllByRole("cell", { name: "2" })).toHaveLength(3);
    expect(controls.getAllByRole("cell", { name: "1" })).toHaveLength(3);
    expect(screen.getByText(/2145 frames processed/)).toHaveTextContent(
      /3 dropped.*1 pending.*36 ms p95/,
    );
    const audit = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(audit.violations.map((v) => v.id)).toEqual([]);
  });

  it("fails closed on inconsistent prompt totals", () => {
    const session = pairedSession();
    session.report.models[0]!.wrong++;
    render(<RecognitionAnalysis {...session} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Paired analysis is unavailable");
    expect(screen.queryByRole("button", { name: "Download analysis" })).toBeNull();
  });
});
