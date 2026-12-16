import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { Prediction } from "./Results";

describe("demo", () => {
  it("explains missing assets and keeps prompts and navigation independent of camera access", async () => {
    const getUserMedia = vi.fn();
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("Preview only");
    expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByText(/loose fist/)).toBeVisible();
    expect(screen.getByTestId("processed-frames")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("link", { name: "Camera Help" }));
    expect(await screen.findByRole("heading", { name: "Camera Help" })).toHaveFocus();
    expect(screen.getByText(/rest, sign, then rest/i)).toBeVisible();
    expect(screen.getByText(/without telling the model/i)).toBeVisible();
    expect(screen.queryByText(/npm run/)).toBeNull();
    expect(screen.queryByLabelText("Camera preview")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("keeps the recording and help bookmarks usable without installed models", () => {
    render(
      <MemoryRouter initialEntries={["/sessions"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Record & Annotate" })).not.toHaveFocus();
    expect(document.title).toContain("Record & Annotate");
    expect(screen.queryByRole("button", { name: "Evaluation" })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Live Recognition" }));
    expect(screen.getByRole("heading", { name: "Live Recognition" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Camera Help" })).toHaveAttribute("href", "/guide");
  });

  it("distinguishes a prediction, other motion, abstention and inactivity", () => {
    const { rerender } = render(
      <Prediction decision={{ kind: "target", label: "thank_you", confidence: 0.812 }} />,
    );
    expect(screen.getByText("Thank you")).toBeVisible();
    expect(screen.getByText("81.2%")).toBeVisible();
    rerender(<Prediction decision={{ kind: "other", label: "other", confidence: 0.97 }} />);
    expect(screen.getByText("Other motion")).toBeVisible();
    rerender(<Prediction decision={{ kind: "abstain" }} />);
    expect(screen.getByText("Uncertain")).toBeVisible();
    expect(screen.queryByRole("meter")).toBeNull();
    rerender(<Prediction decision={{ kind: "inactive" }} />);
    expect(screen.getByText("No gesture yet")).toBeVisible();
  });
});
