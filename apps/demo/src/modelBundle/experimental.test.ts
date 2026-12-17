import { describe, expect, it } from "vitest";

import contract from "../../resources/experimental-v1.json";
import {
  experimentalAvailable,
  loadExperimentalModel,
  supportsExperimentalTrial,
  verifyExperimentalModel,
} from "./experimental";

describe("experimental model compatibility", () => {
  it("requires an explicit local install even for a compatible recipe", async () => {
    expect(supportsExperimentalTrial(contract)).toBe(true);
    expect(experimentalAvailable).toBe(false);
    await expect(loadExperimentalModel(new AbortController().signal)).rejects.toThrow(
      "experimental.asset.invalid",
    );
    await expect(verifyExperimentalModel(new ArrayBuffer(1))).rejects.toThrow(
      "experimental.asset.invalid",
    );
  });

  it("cannot run a new hands and pose trial on the single-hand stream", () => {
    const streams = ["primary-hand", "second-hand", "pose"];
    const requirements = {
      requiredStreams: streams,
      recipe: "synthetic-two-hand-pose",
      timingPolicy: "synthetic-synchronized",
    };
    expect(supportsExperimentalTrial(requirements)).toBe(false);
    expect(supportsExperimentalTrial({ ...contract, requiredStreams: streams })).toBe(false);
    const runtime = {
      streams,
      recipe: requirements.recipe,
      timingPolicy: requirements.timingPolicy,
    };
    expect(supportsExperimentalTrial(requirements, runtime)).toBe(true);
    expect(
      supportsExperimentalTrial(requirements, { ...runtime, streams: streams.slice(0, 2) }),
    ).toBe(false);
    expect(supportsExperimentalTrial(requirements, { ...runtime, recipe: contract.recipe })).toBe(
      false,
    );
    expect(
      supportsExperimentalTrial(requirements, { ...runtime, timingPolicy: contract.timingPolicy }),
    ).toBe(false);
  });

  it("rejects malformed or incomplete declarations", () => {
    for (const requirements of [
      null,
      {},
      { ...contract, requiredStreams: [] },
      { ...contract, requiredStreams: ["primary-hand", "primary-hand"] },
      { ...contract, requiredStreams: [null] },
      { ...contract, recipe: "pos_vel_handscale_smooth_30f_v1" },
      { ...contract, timingPolicy: undefined },
    ])
      expect(supportsExperimentalTrial(requirements)).toBe(false);
  });
});
