import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { VisitorApp } from "./VisitorApp";

function visit(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <VisitorApp />
    </MemoryRouter>,
  );
}

describe("public illustration", () => {
  it("lets visitors step through Hello and return to the five-gesture overview", () => {
    const { container } = visit("/");
    expect(container.querySelectorAll("figure circle")).toHaveLength(21);
    fireEvent.click(screen.getByRole("link", { name: "Try an example" }));
    expect(screen.getByRole("heading", { name: "Hello" })).toBeVisible();
    const description = screen.getByRole("status");
    expect(description).toHaveAttribute("aria-atomic", "true");
    for (const [name, text] of [
      ["Start", "forehead"],
      ["Move", "outward"],
      ["Finish", "rest"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      expect(button).toHaveFocus();
      expect(screen.getByRole("button", { pressed: true })).toBe(button);
      expect(screen.getByRole("status")).toBe(description);
      expect(description).toHaveTextContent(text);
    }
    fireEvent.click(screen.getByRole("link", { name: /Overview/ }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it.each(["/sessions", "/accuracy", "/replay", "/guide", "/sessions?example=1"])(
    "resolves %s to the public home page",
    async (path) => {
      const { container } = visit(path);
      expect(await screen.findByRole("link", { name: "Try an example" })).toBeVisible();
      expect(container.querySelector("video,input,main button")).toBeNull();
      expect(screen.getByRole("link", { name: "Live Demo" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    },
  );
});

describe("visitor navigation", () => {
  it("opens only working links and focuses the heading on each destination", () => {
    visit("/");
    expect(document.title).toBe("Live Demo · SignLab");
    for (const [name, heading] of [
      ["Explore", "Hello"],
      ["Research", "Why does a gesture get missed?"],
      ["About", "About SignLab"],
    ]) {
      const links = within(screen.getByRole("navigation", { name: "Main" }));
      fireEvent.click(links.getByRole("link", { name }));
      expect(screen.getByRole("heading", { level: 1, name: heading })).toHaveFocus();
      expect(screen.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      expect(document.title).toBe(name + " · SignLab");
      if (name === "Research") {
        expect(screen.getByRole("link", { name: "Read the test protocol" })).toHaveAttribute(
          "href",
          "https://github.com/peterbucci/signlab-platform/blob/main/docs/PERFORMANCE.md",
        );
      }
    }
    expect(screen.getByRole("link", { name: "View source" })).toHaveAttribute(
      "href",
      "https://github.com/peterbucci/signlab-platform",
    );
    fireEvent.click(screen.getByRole("link", { name: "Back to demo" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Try an example" })).toBeVisible();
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
      initialEntries: ["/example", "/about"],
    });
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("heading", { name: "About SignLab" })).toBeVisible();
    await router.navigate(-1);
    expect(await screen.findByRole("heading", { name: "Hello" })).toHaveFocus();
  });
});
