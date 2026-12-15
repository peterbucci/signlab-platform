import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { diagnosticExport } from "../accuracy/diagnosticExport";
import { prepareReplayInference } from "../inference/replayInference";
import { Replay } from "./Replay";

vi.mock("../inference/replayInference", () => ({ prepareReplayInference: vi.fn() }));
vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  installedModels: ["desktop-dense"],
}));

const missed = JSON.stringify(
  diagnosticExport(
    [
      {
        number: 7,
        cue: "hello",
        first: 10,
        last: 15,
        frames: [],
        clips: [],
        truncated: false,
        issues: [],
      },
    ],
    ["desktop-dense"],
  ),
);

function mount() {
  const engine = { predict: vi.fn(), dispose: vi.fn() };
  const prepare = vi
    .mocked(prepareReplayInference)
    .mockReset()
    .mockImplementation((signal) => {
      signal.addEventListener("abort", engine.dispose);
      return Promise.resolve(engine);
    });
  const view = render(
    <MemoryRouter>
      <Replay />
    </MemoryRouter>,
  );
  return { ...view, engine, prepare };
}

async function select(text: () => Promise<string>, size = 1000) {
  const input = await screen.findByLabelText("Diagnostic JSON");
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { files: [{ size, text }] } });
}

describe("private replay", () => {
  it("checks the file before use, hides raw parse errors and releases a completed replay", async () => {
    const { engine, container } = mount();
    const read = vi.fn();
    await select(read, 65 * 1024 * 1024);
    expect(await screen.findByRole("alert")).toHaveTextContent("64 MiB");
    expect(read).not.toHaveBeenCalled();
    await select(() => Promise.resolve("sensitive text"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not read");
    expect(container).not.toHaveTextContent("sensitive text");
    await select(() => Promise.resolve(missed));
    const scores = await screen.findByRole("table", { name: "First scores" });
    expect(within(scores).getByText("#7")).toBeVisible();
    expect(within(scores).getAllByText("Missed")).toHaveLength(2);
    expect(engine.predict).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalledOnce();
    const results = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, "link-in-text-block": { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Discard replay" }));
    expect(screen.queryByText("#7")).toBeNull();
    expect(screen.getByRole("button", { name: "Prepare models" })).toBeVisible();
  });

  it.each(["discard", "exit", "pagehide"])(
    "ignores a delayed file read after %s",
    async (action) => {
      const { engine, unmount } = mount();
      let resolve!: (text: string) => void;
      const pending = new Promise<string>((done) => {
        resolve = done;
      });
      await select(() => pending);
      if (action === "exit") unmount();
      else if (action === "pagehide") fireEvent(window, new Event("pagehide"));
      else fireEvent.click(screen.getByRole("button", { name: "Discard replay" }));
      await act(async () => {
        resolve(missed);
        await pending;
      });
      expect(engine.dispose).toHaveBeenCalledOnce();
      expect(screen.queryByRole("table")).toBeNull();
    },
  );
});
