import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import report from "../../../resources/landmarks.json";
import LandmarkResults from "./LandmarkResults";
import { sum } from "./format";

afterEach(cleanup);

test("the reviewed report distinguishes clips, predictions and missing streams", () => {
  expect(report.scope).toBe("development-only");
  expect(report.protocol_sha256).toBe(
    "988e3f549c92279b26f4e4b4ada7f00081b993e51cec7a46f184306938ea2544",
  );
  expect(report.shortlist).toEqual(["A", "A-body"]);
  expect(report.matched_train).toBe(2475);
  expect(Object.keys(report.support)).toHaveLength(10);
  expect(report.support.B.validation).toBe(0);
  expect(report.plans).not.toHaveProperty("B");
  expect(report.plans["A-body"].full.misses_by_sign).toEqual([0, 0, 0, 0, 3]);
  for (const cohort of ["matched", "full"] as const) {
    const a = report.plans.A[cohort];
    const image = report.plans["A-image"][cohort];
    const body = report.plans["A-body"][cohort];
    for (const result of [a, image, body]) {
      expect(result.count).toBe(cohort === "matched" ? 693 : 694);
      expect(result.by_sign).toEqual(a.by_sign);
      expect(result.seeds.map((s) => s.seed)).toEqual([42, 43, 44]);
      expect(sum(result.seeds.map((s) => s.correct))).toBe(result.correct);
      expect(result.correct).toBe(sum(result.confusion.map((row, i) => row[i]!)));
      result.confusion.forEach((row, i) => {
        expect(sum(row) + result.misses_by_sign[i]!).toBe(result.by_sign[i]! * 3);
      });
    }
    for (const [before, after, pair] of [
      [a, image, report.pairs["A-image"].A[cohort]],
      [a, body, report.pairs["A-body"].A[cohort]],
      [image, body, report.pairs["A-body"]["A-image"][cohort]],
    ] as const) {
      expect(after.correct - before.correct).toBe(pair.gains - pair.losses);
      const wins = after.seeds.filter((s, i) => s.correct > before.seeds[i]!.correct);
      expect(wins).toHaveLength(pair.wins);
    }
  }
});

test("a bookmark restores both the reference and cohort, with safe defaults", () => {
  const { rerender } = render(<LandmarkResults hash="#landmarks?pair=frame&cohort=full" />);
  const table = within(screen.getByRole("table", { name: "Recall by sign" }));
  const headers = table.getAllByRole("columnheader").map((t) => t.textContent);
  expect(headers).toEqual(["Sign", "A-image", "A-body", "Change (pp)"]);
  expect(table.getByText("134 clips")).toBeDefined();
  const matched = screen.getByRole("link", { name: "Matched clips (693)" });
  expect(matched.getAttribute("href")).toBe("#landmarks?pair=frame&cohort=matched");
  rerender(<LandmarkResults hash="#landmarks?pair=__proto__&cohort=bogus" />);
  expect(table.getByRole("columnheader", { name: "A" })).toBeDefined();
  expect(table.getByText("133 clips")).toBeDefined();
  expect(matched.getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("95.91%")).toBeDefined();
  expect(screen.getByText("97.07%")).toBeDefined();
});
