import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Button, Disclosure, Notice } from "./Controls";

describe("shared controls", () => {
  it("keeps ordinary actions from submitting a form and honors disabled state", () => {
    const submit = vi.fn();
    const press = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Button variant="choice" aria-pressed={true} onClick={press}>
          First
        </Button>
        <Button disabled onClick={press}>
          Wait
        </Button>
        <Button variant="primary" type="submit">
          Save
        </Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "First", pressed: true }));
    fireEvent.click(screen.getByRole("button", { name: "Wait" }));
    expect(press).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(submit).toHaveBeenCalledOnce();
  });

  it("reveals labeled controls only when requested", () => {
    render(
      <Disclosure label="Options">
        <label>
          Choose a value
          <input />
        </label>
      </Disclosure>,
    );
    expect(screen.getByLabelText("Choose a value")).not.toBeVisible();
    fireEvent.click(screen.getByText("Options"));
    expect(screen.getByLabelText("Choose a value")).toBeVisible();
  });

  it("uses an ordinary status during loading and an alert with a recovery action on failure", () => {
    const retry = vi.fn();
    const { rerender } = render(<Notice>Preparing</Notice>);
    expect(screen.getByRole("status")).toHaveAttribute("aria-atomic", "true");
    rerender(
      <Notice tone="error">
        Could not start. <Button onClick={retry}>Try again</Button>
      </Notice>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not start.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
