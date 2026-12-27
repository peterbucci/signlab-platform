import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DatasetSelection } from "./DatasetSelection";
import { Catalog } from "./Catalog";
import type { Source } from "./records";

afterEach(cleanup);

const source: Source = {
  id: "first-version",
  dataset_id: "fixture",
  dataset: "Five signs development",
  route: "raw",
  origin: "synthetic",
  digest: "manifest",
  permission: "approval",
  use: "extraction",
  train: 16,
  validation: 5,
  eligible: 21,
  grouped: 21,
  excluded: 0,
  duplicates: 0,
  missing_files: 0,
  unmatched: 0,
  classes: { yes: 5, no: 4, hello: 4, please: 4, "thank you": 4 },
  features: [],
  batches: [],
};

test("an empty experiment offers dataset management without a competing placeholder card", () => {
  render(<DatasetSelection sources={[]} value="" disabled={false} onChange={vi.fn()} />);
  expect(screen.getByText(/No registered datasets yet/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Manage datasets" }).getAttribute("href")).toBe(
    "#datasets",
  );
  expect(screen.queryByRole("heading", { name: "Dataset overview" })).toBeNull();
});

test("the overview disambiguates versions and makes source quality and split explicit", () => {
  const version = {
    ...source,
    id: "second-version",
    excluded: 2,
    missing_files: 1,
    duplicates: 1,
    unmatched: 3,
  };
  const choose = vi.fn();
  render(
    <DatasetSelection
      sources={[source, version]}
      source={version}
      value={version.id}
      disabled={false}
      onChange={choose}
    />,
  );
  expect(screen.getByRole("option", { name: "Five signs development · first-ve" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Five signs development · second-v" })).toBeTruthy();
  expect(screen.getByText("Sign examples")).toBeTruthy();
  expect(screen.getByText("Unique signs")).toBeTruthy();
  expect(screen.getByText("Dataset type")).toBeTruthy();
  const datasetType = screen.getByText("Dataset type").parentElement!;
  expect(within(datasetType).getByText("Synthetic")).toBeTruthy();
  expect(within(datasetType).getByText("*")).toBeTruthy();
  const footnote = screen.getByText(/generated for workflow testing only/i);
  expect(datasetType.querySelector("dd")?.getAttribute("aria-describedby")).toBe(footnote.id);
  expect(screen.getByText("Dataset contains")).toBeTruthy();
  expect(screen.getByText("Existing hand landmarks")).toBeTruthy();
  const warning = screen.getByRole("button", { name: "Review sign example issues" });
  expect(warning.closest("dt")?.textContent).toContain("Sign examples");
  fireEvent.click(warning);
  const tooltip = screen.getByRole("tooltip");
  expect(within(tooltip).getByText("1 duplicate clip")).toBeTruthy();
  expect(within(tooltip).getByText(/2 excluded clips \(1 unavailable file/)).toBeTruthy();
  expect(within(tooltip).getByText(/3 unmatched clips/)).toBeTruthy();
  fireEvent.keyDown(warning, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  const split = screen.getByRole("heading", { name: "Training & validation split" }).parentElement!;
  expect(within(split).getByText("16")).toBeTruthy();
  expect(within(split).getByText("5")).toBeTruthy();
  const details = screen.getByText("Dataset details").closest("details")!;
  expect(details.open).toBe(false);
  expect(footnote.nextElementSibling).toBe(details);
  expect(within(details).queryByText("Permitted use")).toBeNull();
  expect(within(details).queryByText("Source review")).toBeNull();
  expect(within(details).getByText("Signer/session coverage")).toBeTruthy();
  expect(within(details).getByText("21 / 21 examples")).toBeTruthy();
  const approved = within(details).getByText("Approved use").parentElement!;
  expect(within(approved).getByText("Extraction, training & validation")).toBeTruthy();
  expect(within(details).queryByText(/independent evaluation/)).toBeNull();
  for (const label of ["Dataset ID", "Version ID", "Manifest SHA-256", "Approval digest"]) {
    expect(within(details).queryByText(label)).toBeNull();
  }
  fireEvent.change(screen.getByRole("combobox", { name: "Dataset version" }), {
    target: { value: source.id },
  });
  expect(choose).toHaveBeenCalledWith(source.id);
});

test("a clean dataset has only the coverage and approved use in details", () => {
  render(
    <DatasetSelection
      sources={[source]}
      source={source}
      value={source.id!}
      disabled={false}
      onChange={vi.fn()}
    />,
  );
  expect(screen.queryByRole("status")).toBeNull();
  const details = screen.getByText("Dataset details").closest("details")!;
  expect(details.open).toBe(false);
  expect(within(details).queryByText("Source review")).toBeNull();
  expect(screen.queryByRole("button", { name: "Review sign example issues" })).toBeNull();
  expect(screen.queryByText("Training unavailable")).toBeNull();
  expect(Array.from(details.querySelectorAll("dt"), (dt) => dt.textContent)).toEqual([
    "Signer/session coverage",
    "Approved use",
  ]);
});

test("extraction-only datasets retain the split section with a neutral unavailable state", () => {
  const extract = { ...source, train: 0, validation: 0, grouped: 0 };
  render(
    <DatasetSelection
      sources={[extract]}
      source={extract}
      value={extract.id!}
      disabled={false}
      onChange={vi.fn()}
    />,
  );
  const details = screen.getByText("Dataset details").closest("details")!;
  expect(within(details).getByText("Extraction only")).toBeTruthy();
  expect(screen.queryByText("Training unavailable")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review sign example issues" }));
  expect(screen.getByRole("tooltip").textContent).toBe(
    "21 eligible examples missing signer/session IDs",
  );
  expect(within(details).queryByText("Source review")).toBeNull();
  const split = screen.getByRole("heading", { name: "Training & validation split" }).parentElement!;
  expect(within(split).getByText("Training")).toBeTruthy();
  expect(within(split).getByText("Validation")).toBeTruthy();
  expect(within(split).getAllByText("—")).toHaveLength(2);
  expect(within(split).getByText("No approved split")).toBeTruthy();
});

test("video datasets with no approved split show training availability without a data quality warning", () => {
  const video = { ...source, route: "video" as const, train: 0, validation: 0 };
  render(
    <DatasetSelection
      sources={[video]}
      source={video}
      value={video.id!}
      disabled={false}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByText("Recorded videos")).toBeTruthy();
  expect(screen.getByText("No approved split")).toBeTruthy();
  expect(screen.queryByText("Training unavailable")).toBeNull();
  expect(screen.queryByRole("button", { name: "Review sign example issues" })).toBeNull();
  expect(screen.queryByText("Source review")).toBeNull();
  expect(screen.getByRole("heading", { name: "Training & validation split" })).toBeTruthy();
});

test("a duplicate warning lists only the nonzero issue, without an approval warning", () => {
  const duplicate = { ...source, duplicates: 1, train: 0, validation: 0 };
  render(
    <DatasetSelection
      sources={[duplicate]}
      source={duplicate}
      value={duplicate.id!}
      disabled={false}
      onChange={vi.fn()}
    />,
  );
  fireEvent.pointerEnter(
    screen.getByRole("button", { name: "Review sign example issues" }).parentElement!,
  );
  expect(screen.getByRole("tooltip").textContent).toBe("1 duplicate clip");
  expect(screen.queryByText("Training unavailable")).toBeNull();
  expect(screen.queryByText("Source review")).toBeNull();
});

test.each(["licensed", "participant"] as const)(
  "%s datasets do not display the synthetic note or an unnecessary approval disclaimer",
  (origin) => {
    const dataset = { ...source, origin };
    render(
      <DatasetSelection
        sources={[dataset]}
        source={dataset}
        value={dataset.id!}
        disabled={false}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByText(/generated for workflow testing only/i)).toBeNull();
    expect(screen.queryByText("*")).toBeNull();
    const details = screen.getByText("Dataset details").closest("details")!;
    const approved = within(details).getByText("Approved use").parentElement!;
    expect(within(approved).getByText("Extraction, training & validation")).toBeTruthy();
    expect(within(details).queryByText(/independent evaluation/)).toBeNull();
  },
);

test("the Datasets catalog retains full quality review, copyable provenance, and evaluation restrictions", () => {
  render(<Catalog sources={[source]} busy={false} start={vi.fn()} register={vi.fn()} />);
  for (const label of ["Eligible", "Excluded", "Duplicates", "Unmatched"]) {
    expect(screen.getByText(label, { exact: true })).toBeTruthy();
  }
  expect(screen.getByText(/Not approved for independent evaluation/)).toBeTruthy();
  expect(screen.getByText(/Extraction, training & validation/)).toBeTruthy();
  const provenance = screen.getByText("Provenance & permissions").closest("details")!;
  for (const [label, value] of [
    ["Dataset ID", source.dataset_id],
    ["Version ID", source.id],
    ["Manifest SHA-256", source.digest],
    ["Approval digest", source.permission],
  ] as const) {
    const row = within(provenance).getByText(label).parentElement!;
    expect(row.querySelector("code")?.textContent).toBe(value);
    expect(within(row).getByText("Copy", { exact: true })).toBeTruthy();
  }
});
