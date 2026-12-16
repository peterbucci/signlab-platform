import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { drawFrame } from "../sessions/media";
import type { Interval, SessionMedia } from "../sessions/session";
import { SessionEditor } from "./SessionEditor";

vi.mock("../sessions/media", () => ({ drawFrame: vi.fn() }));

const media: SessionMedia = {
  file: new File([], "private-camera.y4m"),
  recorded: false,
  sha256: "e".repeat(64),
  fps: 30,
  frames: 60,
  headerBytes: 41,
  sourceStartUs: 1_000_000,
  timestampsUs: null,
};

function mount(rows: Interval[] = [], source: SessionMedia = media) {
  const changed = vi.fn();
  const pending = vi.fn();
  function Harness() {
    const [intervals, setIntervals] = useState(rows);
    return (
      <main>
        <h1>Review</h1>
        <SessionEditor
          media={source}
          onPendingChange={pending}
          intervals={intervals}
          onChange={(value) => {
            setIntervals(value);
            changed(value);
          }}
        />
      </main>
    );
  }
  return { ...render(<Harness />), changed, pending };
}

const slider = () => screen.getByRole("slider", { name: "Session frame" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const combo = (name: string) => screen.getByRole("combobox", { name });
const select = (name: string, value: string) =>
  fireEvent.change(combo(name), { target: { value } });
const tag = (name: string) => screen.getByRole("checkbox", { name });
const key = (key: string) => fireEvent.keyDown(slider(), { key });
const frame = (value: number) => fireEvent.change(slider(), { target: { value } });
async function seek(value: number) {
  frame(value);
  await waitFor(() => expect(button("Set start")).toBeEnabled());
}

const hello: Interval = {
  first: 12,
  last: 17,
  label: "hello",
  scenarios: ["fast"],
  reviewed: true,
  truncated: false,
};

describe("continuous session annotation", () => {
  it("marks exact inclusive frames with keyboard or buttons and requires fresh review after an edit", async () => {
    vi.mocked(drawFrame).mockReset().mockResolvedValue(undefined);
    const { changed, container, pending } = mount();
    expect(pending).toHaveBeenLastCalledWith(false);
    expect(button("Previous frame")).toBeDisabled();
    expect(button("Add interval")).toBeDisabled();
    await seek(13);
    key("i");
    expect(pending).toHaveBeenLastCalledWith(true);
    await seek(17);
    click("Next frame");
    await waitFor(() => expect(button("Set end")).toBeEnabled());
    click("Set end");
    expect(slider()).toHaveValue("18");
    expect(drawFrame).toHaveBeenLastCalledWith(
      media,
      17,
      screen.getByRole("img"),
      expect.any(AbortSignal),
    );
    select("Label", "hello");
    fireEvent.click(tag("Slow"));
    fireEvent.click(tag("Fast"));
    expect(tag("Slow")).not.toBeChecked();
    expect(combo("Review status")).toHaveValue("draft");
    select("Review status", "reviewed");
    click("Add interval");
    expect(changed).toHaveBeenCalledWith([hello]);
    expect(pending).toHaveBeenLastCalledWith(false);
    expect(slider()).toHaveValue("19");
    expect(container).toHaveTextContent("1 reviewed sign");
    click("Edit Hello frames 13 to 18");
    await seek(19);
    key("O");
    expect(combo("Review status")).toHaveValue("draft");
    click("Update interval");
    expect(changed).toHaveBeenLastCalledWith([{ ...hello, last: 18, reviewed: false }]);
    expect(container).toHaveTextContent("0 reviewed sign");
    expect(container).toHaveTextContent("1 pending");
    expect(container).not.toHaveTextContent(media.file.name);
    await seek(21);
    const report = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(report.violations.map((v) => v.id)).toEqual([]);
  });

  it("guards overlaps and reversed ends, orders adjacent ranges and counts only reviewed no-sign time", async () => {
    vi.mocked(drawFrame).mockReset().mockResolvedValue(undefined);
    const { changed, container } = mount([hello]);
    await seek(6);
    key("I");
    await seek(5);
    key("o");
    select("Label", "inactive");
    fireEvent.click(tag("Idle"));
    expect(screen.queryByRole("checkbox", { name: "Fast" })).toBeNull();
    expect(button("Add interval")).toBeDisabled();
    await seek(13);
    key("o");
    expect(button("Add interval")).toBeDisabled();
    expect(changed).not.toHaveBeenCalled();
    click("Previous frame");
    await seek(12);
    key("o");
    select("Review status", "reviewed");
    click("Add interval");
    const inactive = { ...hello, first: 5, last: 11, label: "inactive", scenarios: ["idle"] };
    expect(changed).toHaveBeenCalledWith([inactive, hello]);
    expect(container).toHaveTextContent("00:00.233 reviewed without signs");
    click("Edit Inactive frames 6 to 12");
    select("Label", "other");
    expect(screen.queryByRole("checkbox", { name: "Idle" })).toBeNull();
    fireEvent.click(tag("Unrelated movement"));
    select("Review status", "truncated");
    click("Update interval");
    expect(changed).toHaveBeenLastCalledWith([
      { ...inactive, label: "other", scenarios: ["unrelated"], truncated: true, reviewed: false },
      hello,
    ]);
    expect(container).toHaveTextContent("00:00.000 reviewed without signs");
    click("Delete Other movement frames 6 to 12");
    expect(changed).toHaveBeenCalledTimes(2);
    click("Confirm delete");
    expect(changed).toHaveBeenLastCalledWith([hello]);
  });

  it("uses measured frame times for the selection, playhead and reviewed duration", async () => {
    vi.mocked(drawFrame).mockReset().mockResolvedValue(undefined);
    const { container } = mount([], {
      ...media,
      recorded: true,
      timestampsUs: [1_000_000, 1_030_000, 1_115_000, 1_148_000],
      frames: 4,
    });
    await seek(2);
    key("i");
    await seek(3);
    expect(slider()).toHaveAttribute("aria-valuetext", "Frame 3 of 4, 00:00.115");
    await seek(2);
    key("o");
    expect(screen.getByText("00:00.085")).toBeVisible();
    select("Label", "other");
    select("Review status", "reviewed");
    click("Add interval");
    await seek(3);
    expect(container).toHaveTextContent("00:00.085 reviewed without signs");
  });

  it("plays only the selected frames in order and pauses playback on manual navigation", async () => {
    vi.mocked(drawFrame).mockReset().mockResolvedValue(undefined);
    mount([hello]);
    await seek(1);
    click("Edit Hello frames 13 to 18");
    await seek(13);
    click("Play selection");
    await waitFor(() => expect(slider()).toHaveValue("18"));
    expect(
      vi
        .mocked(drawFrame)
        .mock.calls.slice(-6)
        .map((call) => call[1]),
    ).toEqual([12, 13, 14, 15, 16, 17]);
    await waitFor(() => expect(button("Play")).toBeEnabled());
    key(" ");
    expect(button("Pause")).toBeEnabled();
    await seek(60);
    expect(button("Play")).toBeEnabled();
    expect(button("Next frame")).toBeDisabled();
    click("Cancel edit");
    expect(
      within(screen.getByRole("region", { name: "Annotated intervals" })).getByText("Reviewed"),
    ).toBeVisible();
  });

  it("cancels stale reads, blocks marking pending frames and keeps disk errors private", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => {
      resolve = done;
    });
    const draw = vi
      .mocked(drawFrame)
      .mockReset()
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error(media.file.name));
    const { container, unmount } = mount();
    expect(button("Set start")).toBeDisabled();
    key("i");
    frame(3);
    expect(draw.mock.calls[0]![3].aborted).toBe(true);
    await act(async () => {
      resolve();
      await pending;
    });
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(container).not.toHaveTextContent(media.file.name);
    expect(button("Set start")).toBeDisabled();
    unmount();
    expect(draw.mock.calls[1]![3].aborted).toBe(true);
  });
});
