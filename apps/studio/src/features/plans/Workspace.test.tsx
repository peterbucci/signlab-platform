import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Workspace } from "./Workspace";
import { read } from "./history";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

test("saved versions survive cloning, edits, reordering and archiving", () => {
  render(<Workspace />);
  click("Save version");
  const initial = read()[0];
  click("Clone");
  click("+ Add group");
  fireEvent.click(within(screen.getByRole("group", { name: "Group 2" })).getByText("Move up"));
  click("Save version");
  click("Archive");
  expect(read()[0]).toEqual(initial);
  expect(read()[1]?.plan.groups.map((g) => g.kind)).toEqual(["position", "desktop-v2"]);
  expect(read()[1]?.archived).toBe(true);
  cleanup();
  render(<Workspace />);
  fireEvent.change(screen.getByLabelText("Open preset or version"), { target: { value: "1" } });
  click("Restore");
  expect(read()[1]?.archived).toBe(false);
  expect(screen.getByText("30 × 128")).toBeTruthy();
});

test("an invalid plan cannot be saved or exported", () => {
  render(<Workspace />);
  click("+ Add group");
  click("+ Add group");
  expect(screen.getByRole("alert").textContent).toContain("already exists");
  expect(screen.queryByRole("link", { name: "Export plan JSON" })).toBeNull();
  click("Save version");
  expect(read()).toHaveLength(0);
});

test("corrupt local history is never overwritten", () => {
  render(<Workspace />);
  click("Save version");
  const key = localStorage.key(0) ?? "";
  localStorage.setItem(key, "corrupt");
  click("Save version");
  expect(screen.getByRole("alert").textContent).toContain("Save failed");
  expect(localStorage.getItem(key)).toBe("corrupt");
});
