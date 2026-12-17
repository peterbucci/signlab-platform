import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import Confusion from "./Confusion";
import { selection } from "./study";

afterEach(cleanup);

test("the same error has different counts and denominators by row, column and run", () => {
  const selected = selection("#results?models=dense-459-v1");
  const { rerender } = render(<Confusion selected={selected} />);
  function pleaseAsThankYou() {
    const table = screen.getByRole("table", { name: "Dense + Attention" });
    const row = within(table).getByRole("row", { name: /^Please / });
    return within(row).getAllByRole("cell")[3]?.textContent;
  }
  expect(pleaseAsThankYou()).toBe("29");
  rerender(<Confusion selected={{ ...selected, mode: "rows" }} />);
  expect(pleaseAsThankYou()).toBe("6.6%");
  rerender(<Confusion selected={{ ...selected, mode: "columns" }} />);
  expect(pleaseAsThankYou()).toBe("6.8%");
  rerender(<Confusion selected={{ ...selected, pooled: false }} />);
  expect(pleaseAsThankYou()).toBe("15");
});
