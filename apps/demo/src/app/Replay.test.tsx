import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import * as boundary from "../accuracy/boundaryBenchmark";
import { diagnosticExport } from "../accuracy/diagnosticExport";
import { prepareReplayInference } from "../inference/replayInference";
import * as comparison from "../modelBundle/comparisonModels";
import { Replay } from "./Replay";

vi.mock("../inference/replayInference", () => ({ prepareReplayInference: vi.fn() }));
vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  get installedModels() {
    return ["desktop-dense"];
  },
}));

function missedFile(models: comparison.ModelId[]) {
  return JSON.stringify(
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
          issues: ["private annotation"],
        },
      ],
      models,
    ),
  );
}

const missed = missedFile(["desktop-dense"]);
const allModels: comparison.ModelId[] = ["desktop-dense", "desktop-tcn", "desktop-lstm"];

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

async function select(text: () => Promise<string>, size = 1000, name = "private.json") {
  const input = await screen.findByLabelText("Diagnostic JSON");
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { files: [{ name, size, text, type: "" }] } });
}

describe("private replay", () => {
  it.each([
    ["signlab-guided-accuracy/1", "/accuracy", "Guided Recognition Test"],
    ["signlab-paired-analysis/1", "/accuracy", "Guided Recognition Test"],
    ["signlab-session-review/1", "/sessions", "Record & Annotate"],
    ["signlab-sessions/1", "/sessions", "Record & Annotate"],
  ])(
    "routes a %s file to the right tool without scoring or disclosing it",
    async (format, route, name) => {
      const { engine, container } = mount();
      expect(screen.getByRole("heading", { name: "Re-evaluate Saved Attempts" })).toBeVisible();
      expect(screen.getByLabelText("Diagnostic JSON")).toHaveAccessibleDescription(
        /hand coordinates/,
      );
      await select(() => Promise.resolve(JSON.stringify({ format, source: "sensitive content" })));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByRole("link", { name })).toHaveAttribute("href", route);
      expect(alert).toHaveTextContent(route === "/accuracy" ? /Download diagnostics/ : /Y4M/);
      expect(container).not.toHaveTextContent(/sensitive content|private\.json/);
      expect(engine.predict).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Diagnostic JSON")).toBeEnabled();
    },
  );

  it("redirects video users before reading a large private recording", async () => {
    mount();
    const read = vi.fn();
    await select(read, 1024 ** 3, "sensitive-video.y4m");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Y4M.*review JSON/);
    expect(within(alert).getByRole("link", { name: "Record & Annotate" })).toHaveAttribute(
      "href",
      "/sessions",
    );
    expect(alert).not.toHaveTextContent("sensitive-video");
    expect(read).not.toHaveBeenCalled();
  });

  it("requires opt-in and three recorded models, then reports missing baseline evidence", async () => {
    vi.spyOn(comparison, "installedModels", "get").mockReturnValue(allModels);
    const { engine, container } = mount();
    const toggle = screen.getByRole("checkbox", { name: "Benchmark gesture boundaries" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await select(() => Promise.resolve(missed));
    expect(await screen.findByRole("alert")).toHaveTextContent("all three models");
    await select(() => Promise.resolve(missedFile(allModels)));
    expect(
      await screen.findByRole("heading", { name: "Gesture boundary benchmark" }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/Baseline unverified.*1 excluded/);
    expect(engine.predict).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalledOnce();
    const table = screen.getByRole("table", { name: "Gesture boundary comparisons" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText("0 / 1")).toBeVisible();
    const sign = screen.getByRole("combobox", { name: "Sign" });
    fireEvent.change(sign, { target: { value: "no" } });
    expect(within(table).getByText("0 / 0")).toBeVisible();
    fireEvent.change(sign, { target: { value: "hello" } });
    fireEvent.click(screen.getByText("Recording quality and exclusions"));
    expect(screen.getByText(/1 no frames/)).toBeVisible();
    expect(container).not.toHaveTextContent("private annotation");
    expect(screen.getByRole("button", { name: "Download benchmark" })).toBeEnabled();
    const audit = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(audit.violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Discard replay" }));
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Prepare models" }));
    await waitFor(() => expect(screen.getByLabelText("Diagnostic JSON")).toBeEnabled());
    expect(screen.getByLabelText("Benchmark gesture boundaries")).not.toBeChecked();
  });

  it("cancels a benchmark in progress without showing stale progress or partial results", async () => {
    vi.spyOn(comparison, "installedModels", "get").mockReturnValue(allModels);
    vi.spyOn(boundary, "benchmarkBoundaries").mockImplementationOnce(
      (_data, _engine, signal, progress) =>
        new Promise((_resolve, reject) => {
          progress?.(1, 8);
          signal.addEventListener("abort", () => {
            progress?.(2, 8);
            reject(new Error("Aborted"));
          });
        }),
    );
    const { engine } = mount();
    fireEvent.click(screen.getByLabelText("Benchmark gesture boundaries"));
    await select(() => Promise.resolve(missedFile(allModels)));
    expect(await screen.findByText(/Compared 1 of 8/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Discard replay" }));
    expect(await screen.findByText(/Replay discarded/)).toBeVisible();
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download benchmark" })).toBeNull();
  });

  it("checks the file before use, hides raw parse errors and releases a completed replay", async () => {
    const { engine, container } = mount();
    expect(screen.getByRole("checkbox", { name: "Benchmark gesture boundaries" })).toBeDisabled();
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
