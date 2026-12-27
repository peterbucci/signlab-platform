import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Metrics } from "./Train";

afterEach(cleanup);

test("each new attempt waits for committed metrics before drawing its own curves", () => {
  const attempt = {
    id: "attempt",
    ordinal: 2,
    started: "",
    ended: null,
    outcome: null,
    epochs: [],
  };
  const { rerender } = render(<Metrics attempt={attempt} total={12} />);
  expect(screen.getByText(/first completed epoch of attempt 2/)).toBeTruthy();
  expect(screen.queryAllByRole("img")).toHaveLength(0);
  const epochs = [
    {
      epoch: 1,
      best: 1,
      loss: 1.62014663219452,
      accuracy: 0.2,
      val_loss: 1.63689267635345,
      val_accuracy: 0,
    },
    {
      epoch: 2,
      best: 1,
      loss: 1.58839011192322,
      accuracy: 4 / 15,
      val_loss: 1.64100897312164,
      val_accuracy: 0,
    },
  ];
  rerender(<Metrics attempt={{ ...attempt, epochs }} total={12} />);
  expect(screen.getByText("Epoch 2 of 12")).toBeTruthy();
  expect(screen.getByText("Best validation · Epoch 1")).toBeTruthy();
  expect(screen.getByText("1.641009")).toBeTruthy();
  expect(screen.getAllByRole("img", { name: /across 2 completed epochs/ })).toHaveLength(2);
});
