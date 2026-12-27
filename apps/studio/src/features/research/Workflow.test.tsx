import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Workflow } from "./Workflow";
import { preparationBlock, progress } from "./progress";
import type { Study, Source } from "./records";

afterEach(cleanup);
const item: Study = {
  experiment_id: "study",
  id: "revision",
  name: "Study",
  version_id: "version",
  revision: 1,
  configured: false,
  trained: false,
  evaluated: false,
  preparing: null,
  scoring: null,
  streams: ["hands"],
  copied_from: null,
  reuse_job: "extraction",
  job: null,
};

test("a completed stage remains the only current step when revisited", () => {
  render(<Workflow item={{ ...item, evaluated: true }} current={3} />);
  const flow = screen.getByRole("group", { name: "Experiment stages" });
  expect(within(flow).getAllByText("Completed")).toHaveLength(7);
  expect(within(flow).getByRole("link", { current: "step" }).textContent).toContain("Model");
});
test("extraction permission alone cannot mark Prepare ready", () => {
  const source = {
    id: "version",
    train: 0,
    validation: 0,
    batches: [{ job: "extraction", units: [] }],
  } as unknown as Source;
  const restricted = { ...item, preparationBlock: preparationBlock(item, [source]) };
  expect(progress(restricted).status).toBe("Blocked");
  render(<Workflow item={restricted} current={1} />);
  expect(screen.getByRole("link", { name: /Prepare Blocked/ }).getAttribute("href")).toMatch(
    /prepare$/,
  );
  expect(screen.queryByRole("link", { name: /Model/ })).toBeNull();
});
test("live and draft labels cannot advance dependent stages", () => {
  const { rerender } = render(<Workflow item={{ ...item, preparing: "running" }} current={2} />);
  expect(screen.getByRole("link", { current: "step" }).textContent).toContain("Running");
  rerender(
    <Workflow item={{ ...item, evaluated: true }} current={3} limit={3} labels={{ 3: "Draft" }} />,
  );
  expect(screen.getAllByRole("link")).toHaveLength(4);
  expect(screen.getByRole("link", { current: "step" }).textContent).toContain("Draft");
});
