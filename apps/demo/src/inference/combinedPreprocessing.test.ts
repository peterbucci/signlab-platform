/// <reference types="node" />
// @vitest-environment node

import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import fixture from "../../fixtures/candidate-runtime-goldens-v1.json";
import localPlan from "../../resources/hand-local-64-1.default.json";
import { absentBodyAnchors, type BodyAnchors, type BodyAnchor } from "../landmarks/protocol";
import { preprocessCombined, type CandidateFrame } from "./candidatePreprocessing";

// SignLab c923c4ae, tests/test_candidate_runtime_goldens.py gap_transition
// with make_feature_fixture(pose_present=True/False). Python derive_feature_sequence
// used combined-64-1.default.json, then little-endian float32(values_q / 1e6).
const WITH_POSE = "7be1e94aaaadd732fd26ad9a2456f9d8925bc66a833a64efeb2294fddcf4d5c9";
const WITHOUT_POSE = "560355c4465a58fbb8a6936da85c828a9775bf66095fa945f84a8d5e28b2bfa1";
const digest = (input: Float32Array | string) => createHash("sha256").update(input).digest("hex");

function shoulders(mirrored: boolean, width = 0.4, height = 0): BodyAnchors {
  const anchors = absentBodyAnchors();
  const visible = (anchor: BodyAnchor, side: -1 | 1): BodyAnchor => ({
    ...anchor,
    present: true,
    imagePoint: {
      x: 0.5 + ((mirrored ? -side : side) * width) / 2,
      y: 0.4 + (side * height) / 2,
      z: 0,
      visibility: 0.99,
      presence: 0.99,
    },
  });
  return [
    visible(anchors[0], -1),
    visible(anchors[1], 1),
    anchors[2],
    anchors[3],
    anchors[4],
    anchors[5],
  ];
}

const gaps = fixture.preprocessingCases.filter(({ id }) => id.startsWith("gap_"));

describe("PopSign attention GRU combined_64_frames", () => {
  it("matches the canonical feature plan digest recorded by the training run", () => {
    // The checked-in plan already has canonical key order.
    const combined = {
      ...localPlan,
      plan_id: "combined_64_frames",
      representation: "combined",
      feature_order: [
        ...localPlan.feature_order,
        ...localPlan.hand_slots.flatMap((slot) =>
          ["wrist.x", "wrist.y", "palm.x", "palm.y"].map((axis) => slot + ".body." + axis),
        ),
      ],
    };
    expect(
      digest("signlab.contract/" + combined.schema_version + "\0" + JSON.stringify(combined)),
    ).toBe("ba8bedde078d73e9b5946d9aa115a463cf05eea50a39d5fb6ae01f950bcd01e6");
  });

  it.each(gaps)("matches the full Python tensors for $id with and without pose", (source) => {
    const mirror = source.sourceMirrorState as Parameters<typeof preprocessCombined>[1];
    const quality = source.quality as Parameters<typeof preprocessCombined>[2];
    const frames = source.frames as unknown as readonly CandidateFrame[];
    const bodyAnchors = shoulders(mirror === "mirrored");
    const visible = frames.map((row) => ({ ...row, bodyAnchors }));
    const values = preprocessCombined(visible, mirror, quality);
    expect(values).toHaveLength(64 * 134);
    expect(digest(values)).toBe(WITH_POSE);
    expect(digest(preprocessCombined(frames, mirror, quality))).toBe(WITHOUT_POSE);

    const coincident = visible.map((row) => ({ ...row, bodyAnchors: shoulders(false, 0) }));
    expect(digest(preprocessCombined(coincident, mirror, quality))).toBe(WITHOUT_POSE);
  });

  it("matches Python for resampled, tilted and nearly coincident shoulders", () => {
    const source = gaps.find((entry) => entry.id === "gap_unmirrored")!;
    const row = source.frames[0] as unknown as CandidateFrame;
    const rows = [shoulders(false), shoulders(false, 0.3, 0.2), shoulders(false, 0.006, 0.007)].map(
      (bodyAnchors, i) => ({ ...row, relativeTimestampUs: i * 50_000, bodyAnchors }),
    );
    const values = preprocessCombined(rows, "not_mirrored", {
      timestampDiscontinuityCount: 0,
      gaps: [],
    });
    expect(digest(values)).toBe("1b0bed7e5e856ff14fd6ec05c67d3bd8a9fa7d6efae5cb83930ee7363605fbaf");
  });

  it("only interpolates missing shoulders with approved evidence", () => {
    const source = gaps.find((entry) => entry.id === "gap_unmirrored")!;
    const frames = source.frames as unknown as readonly CandidateFrame[];
    const quality = source.quality as Parameters<typeof preprocessCombined>[2];
    const rows = frames.map((frame, index) => ({
      ...frame,
      bodyAnchors: index === 1 ? absentBodyAnchors() : shoulders(false),
    }));
    const values = preprocessCombined(rows, "not_mirrored", quality);
    expect(values.slice(134 + 126, 2 * 134)).toEqual(new Float32Array(8));
    const approved = preprocessCombined(rows, "not_mirrored", {
      ...quality,
      gaps: [
        ...quality.gaps,
        { ...quality.gaps[0]!, signal: "left_shoulder" },
        { ...quality.gaps[0]!, signal: "right_shoulder" },
      ],
    });
    expect(digest(approved)).toBe(WITH_POSE);
  });

  it("rejects missing image geometry, nonfinite palm points and discontinuities", () => {
    const row = gaps[0]!.frames[0] as unknown as CandidateFrame;
    const [first, second] = row.hands;
    const image = first.imageLandmarks!.map((point, i) =>
      i === 9 ? { ...point, y: Number.NaN } : point,
    );
    for (const imageLandmarks of [null, image.slice(0, 8), image]) {
      const frame: CandidateFrame = { ...row, hands: [{ ...first, imageLandmarks }, second] };
      expect(() =>
        preprocessCombined([frame], "not_mirrored", {
          timestampDiscontinuityCount: 0,
          gaps: [],
        }),
      ).toThrow(/invalid_hand|invalid_landmarks/);
    }
    expect(() =>
      preprocessCombined([row], "not_mirrored", {
        timestampDiscontinuityCount: 1,
        gaps: [],
      }),
    ).toThrow("candidate.preprocessing.invalid_timeline");
  });
});
