import assert from "node:assert/strict";
import { test } from "node:test";

import { playbackOptions } from "./annotated.mjs";

test("selects a verified desktop model for the entire pair", () => {
  assert.deepEqual(playbackOptions(["--paired", "--model=desktop-lstm", "--visible"]), {
    visible: true,
    paired: true,
    models: false,
    model: "desktop-lstm",
  });
  assert.equal(playbackOptions([]).model, undefined);
  assert.equal(playbackOptions(["--models"]).models, true);
});

test("rejects conflicting selections, obsolete models and rate overrides", () => {
  for (const flags of [
    ["--models", "--model=desktop-tcn"],
    ["--models", "--paired"],
    ["--model=desktop-lstm", "--model=desktop-dense"],
    ["--model=constructor"],
    ["--model=tcn"],
    ["--model="],
    ["--fps=30"],
    ["--visible", "--visible"],
  ]) {
    assert.throws(() => playbackOptions(flags), /replay\.(arguments|conflicting_modes)/);
  }
});
