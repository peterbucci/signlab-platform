import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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
    for (const [name, text] of [
      ["Start", "forehead"],
      ["Move", "outward"],
      ["Finish", "rest"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed", "true");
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
      expect(container.querySelector("video,input,button")).toBeNull();
    },
  );
});
