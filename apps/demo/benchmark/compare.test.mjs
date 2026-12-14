import assert from "node:assert/strict";
import { test } from "node:test";

import { schedule } from "./compare.mjs";

test("rotates each installed desktop model through the first slot without splitting cold/warm pairs", () => {
  const models = ["desktop-dense", "desktop-tcn", "desktop-lstm"];
  assert.deepEqual(schedule({ pairs: 4, models }), [
    ["desktop-dense", "desktop-tcn", "desktop-lstm"],
    ["desktop-tcn", "desktop-lstm", "desktop-dense"],
    ["desktop-lstm", "desktop-dense", "desktop-tcn"],
    ["desktop-dense", "desktop-tcn", "desktop-lstm"],
  ]);
  const subset = models.slice(1);
  assert.deepEqual(schedule({ pairs: 2, models: subset }), [
    ["desktop-tcn", "desktop-lstm"],
    ["desktop-lstm", "desktop-tcn"],
  ]);
  assert.throws(() => schedule({ pairs: 0, models }));
  assert.throws(() => schedule({ pairs: 101, models }));
});

test("requires distinct original models and rejects obsolete or unknown IDs", () => {
  for (const models of [
    [],
    ["desktop-dense"],
    ["desktop-tcn", "desktop-tcn"],
    ["desktop-dense", "tcn"],
    ["desktop-tcn", "attention-gru"],
    ["desktop-lstm", "unknown"],
    ["desktop-tcn", "constructor"],
  ]) {
    assert.throws(() => schedule({ pairs: 1, models }), /benchmark.models.invalid/);
  }
});
