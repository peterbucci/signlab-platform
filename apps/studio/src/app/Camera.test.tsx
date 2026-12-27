import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Camera, type CameraBridge } from "./Camera";

afterEach(() => {
  cleanup();
  delete window.signlabDesktop;
});

function mount(camera: CameraBridge) {
  const setup = () => Promise.resolve({});
  window.signlabDesktop = { start: setup, install: setup, sample: setup, camera };
  render(<Camera />);
}

test("desktop checks without launching and gates model-only tools in preview", async () => {
  const camera = vi
    .fn<CameraBridge>()
    .mockResolvedValueOnce("offline")
    .mockResolvedValue("preview");
  mount(camera);
  const start = await screen.findByRole("button", { name: "Start camera tools" });
  expect(camera.mock.calls).toEqual([["check"]]);
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(start);
  await screen.findByText("Preview only");
  expect(camera.mock.calls).toEqual([["check"], ["start"]]);
  for (const tab of ["Accuracy test", "Saved attempts"]) {
    fireEvent.click(screen.getByRole("button", { name: tab }));
    expect(screen.getByText(/requires a verified local model/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Open / })).toBeNull();
  }
  fireEvent.click(screen.getByRole("button", { name: "Go to preview" }));
  expect(screen.getByRole("button", { name: /Open preview/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Record & annotate" }));
  fireEvent.click(screen.getByRole("button", { name: /Open record/ }));
  await screen.findByRole("button", { name: /Open record/ });
  expect(camera).toHaveBeenLastCalledWith("sessions");
});

test("a port conflict can recover, and a stopped service never leaves a dead link", async () => {
  const camera = vi
    .fn<CameraBridge>()
    .mockResolvedValueOnce("conflict")
    .mockResolvedValueOnce("recognition")
    .mockResolvedValue("offline");
  mount(camera);
  await screen.findByText(/port 4176/);
  expect(screen.queryByRole("button", { name: "Start camera tools" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await screen.findByText("Ready");
  fireEvent.click(screen.getByRole("button", { name: "Accuracy test" }));
  fireEvent.click(screen.getByRole("button", { name: /Open accuracy/ }));
  await screen.findByRole("button", { name: "Start camera tools" });
  expect(camera.mock.calls).toEqual([["check"], ["check"], ["accuracy"]]);
});
