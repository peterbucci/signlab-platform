import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Desktop } from "./Desktop";
import { createSample } from "../features/research/createSample";

vi.mock("../features/research/createSample", () => ({ createSample: vi.fn() }));
const modal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
afterEach(() => {
  cleanup();
  delete window.signlabDesktop;
  location.hash = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.mocked(createSample).mockReset();
  if (modal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", modal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

test("startup hides the workspace, acknowledges a long wait, and opens the workspace on completion", async () => {
  vi.useFakeTimers();
  let finish!: (result: { error?: string }) => void;
  const startup = new Promise<{ error?: string }>((resolve) => {
    finish = resolve;
  });
  window.signlabDesktop = {
    start: () => startup,
    install: () => Promise.resolve({}),
    sample: () => Promise.resolve({}),
  };
  render(<Desktop>Workspace</Desktop>);
  expect(screen.getByRole("heading", { name: "SignLab Studio" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Starting local services…");
  expect(screen.queryByText("Workspace")).toBeNull();
  act(() => {
    vi.advanceTimersByTime(8000);
  });
  expect(screen.getByRole("status").textContent).toBe(
    "Still waiting for local services. Keep Studio open.",
  );
  await act(async () => {
    finish({});
    await startup;
  });
  expect(screen.getByText("Workspace")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

test("startup errors retain recovery controls and installation shows its own loading state", async () => {
  let finish!: (result: { error?: string }) => void;
  const installation = new Promise<{ error?: string }>((resolve) => {
    finish = resolve;
  });
  window.signlabDesktop = {
    start: () => Promise.resolve({ error: "Local services unavailable." }),
    install: () => installation,
    sample: () => Promise.resolve({}),
  };
  render(<Desktop>Workspace</Desktop>);
  expect((await screen.findByRole("alert")).textContent).toBe("Local services unavailable.");
  expect(screen.getByRole("button", { name: "Retry connection" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Install service images" }));
  expect(screen.getByRole("status").textContent).toBe("Installing local services…");
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => {
    finish({ error: "Installation cancelled." });
    await installation;
  });
  expect(screen.getByRole("alert").textContent).toBe("Installation cancelled.");
  expect(screen.queryByText("Workspace")).toBeNull();
});

test("only a native menu request creates a sample, prevents duplicate requests and opens Extract", async () => {
  // jsdom does not implement native dialog behavior.
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  let notify: (() => void) | undefined;
  const unsubscribe = vi.fn();
  let resolve!: (value: Awaited<ReturnType<typeof createSample>>) => void;
  const result = new Promise<Awaited<ReturnType<typeof createSample>>>((done) => {
    resolve = done;
  });
  vi.mocked(createSample).mockReturnValue(result);
  window.signlabDesktop = {
    start: () => Promise.resolve({}),
    install: () => Promise.resolve({}),
    sample: () => Promise.resolve({}),
    onSampleRequested: (callback) => {
      notify = callback;
      return unsubscribe;
    },
  };
  const { unmount } = render(<Desktop>Workspace</Desktop>);
  await screen.findByText("Workspace");
  expect(createSample).not.toHaveBeenCalled();
  act(() => {
    notify!();
    notify!();
  });
  expect(createSample).toHaveBeenCalledTimes(1);
  await screen.findByText("Creating sample experiment");
  resolve({ experimentId: "generated-id" });
  await waitFor(() => {
    expect(location.hash).toBe("#experiments/generated-id/extract");
    expect(screen.queryByText("Creating sample experiment")).toBeNull();
  });
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
