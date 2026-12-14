import assert from "node:assert/strict";
import { test } from "node:test";

import { schedule } from "./compare.mjs";

test("interleaves tracking variants without conflating them with cold and warm runs", () => {
  assert.deepEqual(schedule({ pairs: 3 }), [
    [[], ["--hand-only"]],
    [["--hand-only"], []],
    [[], ["--hand-only"]],
  ]);
  assert.throws(() => schedule({ pairs: 1, contrast: "unknown" }));
  assert.throws(() => schedule({ pairs: 0 }));
});

test("delegate comparisons cannot change pose mode between arms", () => {
  assert.deepEqual(schedule({ contrast: "delegate", pairs: 2 }), [
    [[], ["--gpu"]],
    [["--gpu"], []],
  ]);
  assert.deepEqual(schedule({ contrast: "delegate", pairs: 1, handOnly: true }), [
    [["--hand-only"], ["--hand-only", "--gpu"]],
  ]);
  assert.throws(() => schedule({ pairs: 1, contrast: "pose", handOnly: true }));
});
