import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { LiveRecognitionSession } from "../live/liveRecognitionSession";
import { Demo } from "./Demo";

const local = vi.hoisted(() => ({ experimentalAvailable: false }));
vi.mock("../modelBundle/experimental", () => local);
vi.mock("../modelBundle/comparisonModels", async (getOriginal) => ({
  ...(await getOriginal<typeof import("../modelBundle/comparisonModels")>()),
  installedModels: ["desktop-dense", "desktop-tcn", "desktop-lstm"],
}));
vi.mock("../landmarks/landmarkModelAssets", () => ({
  loadLandmarkModelAssets: () => Promise.resolve({ handModelBuffer: new ArrayBuffer(1) }),
}));

function setup(available: boolean) {
  local.experimentalAvailable = available;
  const track = Object.assign(new EventTarget(), { getSettings: () => ({}), stop: vi.fn() });
  const getUserMedia = vi.fn().mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
  });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia, enumerateDevices: () => Promise.resolve([]) },
  });
  render(
    <MemoryRouter>
      <Demo />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Model settings"));
  const model = screen.getByRole("combobox", { name: "Model" });
  return { model, getUserMedia, track };
}

const candidate = { name: /Dense \+ Attention v2 \(experimental\)/ };
const comparisons = { name: "Same gesture comparison" };

describe("local experimental comparison", () => {
  it("keeps the original settings unchanged without a verified local candidate", () => {
    const { model } = setup(false);
    expect(model).toHaveValue("desktop-dense");
    expect(screen.getAllByRole("option")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: "Compare on the same gesture" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", candidate)).toBeNull();
  });

  it("opts in independently of the original selector and comparison, without starting capture", () => {
    const { model, getUserMedia } = setup(true);
    const toggle = screen.getByRole("checkbox", candidate);
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("group", comparisons)).toBeNull();
    fireEvent.change(model, { target: { value: "desktop-lstm" } });
    fireEvent.click(toggle);
    const group = screen.getByRole("group", comparisons);
    expect(within(group).getAllByText("Waiting")).toHaveLength(2);
    expect(group).toHaveTextContent("LSTMPrimary");
    expect(group).toHaveTextContent("Dense + Attention v2Experimental");
    fireEvent.click(screen.getByRole("checkbox", { name: "Compare all original models" }));
    expect(within(group).getAllByText("Waiting")).toHaveLength(4);
    fireEvent.click(toggle);
    expect(within(group).getAllByText("Waiting")).toHaveLength(3);
    expect(group).not.toHaveTextContent("Experimental");
    expect(model).toHaveValue("desktop-lstm");
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("stops on failure and restores the selected original without restarting the camera", async () => {
    const { model, track, getUserMedia } = setup(true);
    vi.spyOn(LiveRecognitionSession.prototype, "initialize").mockRejectedValueOnce(
      new Error("private details"),
    );
    const toggle = screen.getByRole("checkbox", candidate);
    fireEvent.change(model, { target: { value: "desktop-tcn" } });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
    expect(toggle).toBeDisabled();
    const restore = await screen.findByRole("button", { name: "Use original models" });
    expect(track.stop).toHaveBeenCalledOnce();
    expect(screen.queryByText(/private details/)).toBeNull();
    fireEvent.click(restore);
    expect(toggle).not.toBeChecked();
    expect(model).toHaveValue("desktop-tcn");
    expect(screen.queryByRole("group", comparisons)).toBeNull();
    expect(screen.getByTestId("mode")).toHaveTextContent("Recognition");
    expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });
});
