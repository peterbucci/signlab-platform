import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Dashboard } from "./Dashboard";
import type { Source, Study } from "./records";

afterEach(cleanup);
const item: Study = {
  experiment_id: "sample",
  id: "revision",
  name: "Generated sample test",
  revision: 1,
  configured: false,
  trained: false,
  evaluated: false,
  scoring: null,
  preparing: null,
  version_id: "generated-version",
  streams: ["hands"],
  reuse_job: null,
  copied_from: null,
  job: null,
};
const source: Source = {
  id: "generated-version",
  dataset_id: "fixture",
  dataset: "Five signs development",
  route: "raw",
  origin: "synthetic",
  digest: "test",
  permission: "generated",
  use: "extraction",
  train: 16,
  validation: 5,
  eligible: 21,
  duplicates: 0,
  excluded: 0,
  missing_files: 0,
  unmatched: 0,
  grouped: 21,
  classes: {},
  features: [],
  batches: [],
};

test("a configured generated dataset shows a separate origin badge and extraction progress", () => {
  const manual = {
    ...item,
    id: "manual-revision",
    experiment_id: "manual",
    name: "Manual experiment",
  };
  render(<Dashboard items={[item, manual]} current={item} sources={[source]} />);
  const row = screen.getByRole("link", { name: item.name }).closest(".item")!;
  expect(row.classList.contains("selected")).toBe(true);
  expect(within(row as HTMLElement).getByText("Five signs development")).toBeTruthy();
  expect(screen.getAllByText("Synthetic data")).toHaveLength(2);
  expect(within(row as HTMLElement).getByText("Ready for extraction")).toBeTruthy();
  const bar = within(row as HTMLElement).getByRole("progressbar");
  expect(bar.getAttribute("value")).toBe("1");
  expect(bar.getAttribute("max")).toBe("7");
  expect(bar.getAttribute("aria-valuetext")).toBe("1 of 7 stages complete");
  expect(
    within(row as HTMLElement)
      .getByRole("link", { name: `Resume ${item.name}` })
      .getAttribute("href"),
  ).toBe("#experiments/sample/extract");
});

test("blocked, active and completed rows preserve their progress and available action", () => {
  const blocked = {
    ...item,
    id: "blocked-revision",
    experiment_id: "blocked",
    name: "Blocked experiment",
    reuse_job: "extract",
    preparationBlock: "Development permission and grouped split required",
  };
  const running = {
    ...item,
    id: "running-revision",
    experiment_id: "running",
    name: "Active experiment",
    configured: true,
    trained: true,
    scoring: "running" as const,
  };
  const completed = {
    ...item,
    id: "done-revision",
    experiment_id: "done",
    name: "Completed experiment",
    evaluated: true,
    version_id: null,
  };
  render(<Dashboard items={[blocked, running, completed]} sources={[source]} />);
  expect(screen.getByText("Preprocessing blocked")).toBeTruthy();
  expect(screen.getByText("Development permission and grouped split required")).toBeTruthy();
  expect(screen.getByText("2 of 7 stages complete")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Review Blocked experiment" }).getAttribute("href")).toBe(
    "#experiments/blocked/prepare",
  );
  expect(screen.getByText("Evaluation running")).toBeTruthy();
  expect(screen.getByText("5 of 7 stages complete")).toBeTruthy();
  expect(screen.getByText("Completed", { exact: true })).toBeTruthy();
  expect(screen.getByText("7 of 7 stages complete")).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "View results for Completed experiment" })
      .getAttribute("href"),
  ).toBe("#experiments/done/register");
  expect(screen.getAllByText("Synthetic data")).toHaveLength(2);
});

test("filtering still matches experiment names and datasets", () => {
  render(<Dashboard items={[item]} sources={[source]} />);
  const filter = screen.getByRole("searchbox", { name: "Filter experiments" });
  fireEvent.change(filter, { target: { value: "five signs" } });
  expect(screen.getByRole("link", { name: item.name })).toBeTruthy();
  fireEvent.change(filter, { target: { value: "no match" } });
  expect(screen.getByText("No experiments match your filter.")).toBeTruthy();
});
