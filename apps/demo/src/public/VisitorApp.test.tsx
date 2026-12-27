import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { VisitorApp } from "./VisitorApp";

function visit(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <VisitorApp />
    </MemoryRouter>,
  );
}

describe("public illustration", () => {
  it("lets visitors step through Hello and return to the overview", () => {
    const { container } = visit("/");
    expect(container.querySelectorAll("figure g[transform] circle")).toHaveLength(21);
    fireEvent.click(screen.getByRole("link", { name: "Try the landmark demo" }));
    expect(screen.getByRole("heading", { name: "Trace Hello." })).toBeVisible();
    const description = screen.getByRole("status");
    expect(description).toHaveAttribute("aria-atomic", "true");
    for (const [name, text] of [
      ["Start", "forehead"],
      ["Move", "outward"],
      ["Finish", "rest"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAccessibleDescription(new RegExp(text));
      button.focus();
      fireEvent.click(button);
      expect(button).toHaveFocus();
      expect(screen.getByRole("button", { pressed: true })).toBe(button);
      expect(screen.getByRole("status")).toBe(description);
      expect(description).toHaveTextContent(text);
    }
    fireEvent.click(screen.getByRole("link", { name: /Overview/ }));
    expect(screen.getByText("5 isolated signs")).toBeVisible();
  });

  it.each(["/sessions", "/accuracy", "/replay", "/guide", "/sessions?example=1"])(
    "resolves %s to the public home page",
    async (path) => {
      const { container } = visit(path);
      expect(await screen.findByRole("link", { name: "Try the landmark demo" })).toBeVisible();
      expect(container.querySelector("video,input")).toBeNull();
      expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    },
  );
});

it("keeps existing example bookmarks and provides manual playback without timers", () => {
  visit("/example");
  expect(screen.getByRole("link", { name: "Demo" })).toHaveAttribute("aria-current", "page");
  const slider = screen.getByRole("slider");
  fireEvent.change(slider, { target: { value: "4.8" } });
  expect(screen.getByRole("status")).toHaveTextContent("Finish");
  fireEvent.click(screen.getByRole("button", { name: "Restart" }));
  expect(slider).toHaveProperty("valueAsNumber", 0);
  expect(screen.getByRole("status")).toHaveTextContent("Start");
});

it("pauses, seeks, reaches the end, replays and cancels the clock when leaving", () => {
  vi.useFakeTimers();
  try {
    visit("/demo");
    const play = () => fireEvent.click(screen.getByRole("button", { name: "Play illustration" }));
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    const slider = screen.getByRole("slider");
    play();
    advance(2000);
    expect(screen.getByRole("status")).toHaveTextContent("Move");
    fireEvent.click(screen.getByRole("button", { name: "Pause illustration" }));
    advance(2000);
    expect(slider).toHaveProperty("valueAsNumber", 2);
    play();
    fireEvent.change(slider, { target: { value: "1" } });
    advance(1000);
    expect(slider).toHaveProperty("valueAsNumber", 1);
    play();
    advance(5000);
    expect(slider).toHaveProperty("valueAsNumber", 6);
    play();
    advance(400);
    expect(slider).toHaveProperty("valueAsNumber", 0.4);
    const clear = vi.spyOn(window, "clearInterval");
    fireEvent.click(screen.getByRole("link", { name: "Overview" }));
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["/", "/studio"])("supports direct chapter selection and cycling at %s", (path) => {
  visit(path);
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("Source manifest");
  fireEvent.click(screen.getByRole("button", { name: "Configure a run" }));
  expect(status).toHaveTextContent("Seeds");
  for (const label of ["Independent test", "Recording"]) {
    fireEvent.click(screen.getByRole("button", { name: "Next chapter" }));
    expect(status).toHaveTextContent(label);
  }
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  expect(status).toHaveTextContent("Source manifest");
  expect(screen.getByRole("button", { name: "Select the data", pressed: true })).toBeVisible();
});

describe("visitor navigation", () => {
  it("opens only working links and focuses the heading on each destination", () => {
    visit("/");
    expect(document.title).toBe("Overview · SignLab");
    for (const [name, heading] of [
      ["Studio", "The experiment workspace."],
      ["Demo", "Trace Hello."],
      ["Engineering", "How the pieces fit."],
      ["Research", "Does wrist motion help?"],
      ["About", "Inside SignLab."],
    ]) {
      const links = within(screen.getByRole("navigation", { name: "Main" }));
      fireEvent.click(links.getByRole("link", { name }));
      expect(screen.getByRole("heading", { level: 1, name: heading })).toHaveFocus();
      expect(screen.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      expect(document.title).toBe(name + " · SignLab");
      if (name === "Research") {
        expect(screen.getByRole("link", { name: "Read the test protocol" })).toHaveAttribute(
          "href",
          "https://github.com/peterbucci/signlab-platform/blob/main/docs/reference/performance.md",
        );
        expect(screen.getByRole("link", { name: "Read the study" })).toHaveAttribute(
          "href",
          "https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md",
        );
      }
    }
    expect(screen.getByRole("link", { name: "View source" })).toHaveAttribute(
      "href",
      "https://github.com/peterbucci/signlab-platform",
    );
    fireEvent.click(screen.getByRole("link", { name: "SignLab home" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Try the landmark demo" })).toBeVisible();
  });

  it("dismisses the menu on Escape, outside interaction or navigation", () => {
    visit("/");
    const button = screen.getByRole("button", { name: "Menu" });
    const link = screen.getByRole("link", { name: "About" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    link.focus();
    fireEvent.keyDown(link, { key: "Escape" });
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole("main"));
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    fireEvent.click(link);
    expect(screen.getByRole("button", { name: "Menu" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("returns focus to the page heading after Back", async () => {
    const router = createMemoryRouter([{ path: "*", element: <VisitorApp /> }], {
      initialEntries: ["/demo", "/about"],
    });
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("heading", { name: "Inside SignLab." })).toBeVisible();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(await screen.findByRole("heading", { name: "Trace Hello." })).toHaveFocus();
  });
});
