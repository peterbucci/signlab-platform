import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import study from "../../../resources/grid.json";
import GridResults from "./GridResults";
import { cells, difference, gridLink, matrix, rank, selection, title, type Choice } from "./grid";
import { percent } from "./format";

afterEach(cleanup);

test("all nine results use the reviewed split, including missing shoulder data", () => {
  expect(study.format).toBe("signlab-cross-validation/1");
  expect(study.scope).toBe("development-only");
  expect(study.labels).toEqual(["hello", "no", "please", "thank you", "yes"]);
  expect(study.shortlist[0]).toBe("dense-459-v1__A");
  expect(Object.keys(cells).sort()).toEqual(matrix.flat().sort());
  for (const id of matrix.flat()) {
    const cell = cells[id];
    expect(id).toBe(cell.family + "__" + cell.plan);
    expect(cell.matched.count).toBe(693);
    expect(cell.full.count).toBe(694);
    expect(cell.matched.misses).toBe(0);
    expect(cell.full.misses).toBe(
      cell.full.seeds.length * (cell.full.count - cell.coverage.available),
    );
    for (const set of ["matched", "full"] as const) {
      const column = study.rankings[set][
        cell.plan as keyof typeof study.rankings.matched
      ] as Choice[];
      const result = cell[set];
      expect(result.seeds.map((s) => s.seed)).toEqual([42, 43, 44]);
      const first = column.findIndex((k) => cells[k][set].correct === result.correct);
      expect(rank(id, set)).toBe(first + 1);
      expect(result.accuracy).toBeCloseTo(result.correct / (result.count * result.seeds.length));
    }
  }
});

test("all comparisons hold one axis fixed and count seed wins in the selected direction", () => {
  for (const set of ["matched", "full"] as const) {
    for (const pick of matrix.flat()) {
      const { sameModel, sameInput } = selection("#grid?pick=" + pick);
      expect(sameInput).toHaveLength(2);
      expect(sameModel).toHaveLength(2);
      for (const ref of [...sameInput, ...sameModel]) {
        expect(cells[pick].family === cells[ref].family).not.toBe(
          cells[pick].plan === cells[ref].plan,
        );
        const selected = selection(gridLink(pick, ref, set));
        expect(selected.reference).toBe(ref);
        const a = cells[ref][set];
        const b = cells[pick][set];
        const { gains, losses, wins } = difference(selected);
        expect(gains - losses).toBe(b.correct - a.correct);
        expect(wins).toBe(b.seeds.filter((seed, i) => seed.correct > a.seeds[i]!.correct).length);
        expect(difference(selection(gridLink(ref, pick, set))).gains).toBe(losses);
      }
    }
  }
});

test("invalid or diagonal references fall back to a valid pair, and bookmarks restore the scores", () => {
  expect(selection("#grid?pick=__proto__&ref=constructor&set=bogus")).toEqual(selection("#grid"));
  expect(selection("#grid?pick=mamba-v1__A-body&ref=dense-459-v1__A").reference).toBe(
    "mamba-v1__A",
  );
  const pick = "mamba-v1__A-body",
    ref = "cnn-transformer-v1__A-body";
  render(<GridResults hash={gridLink(pick, ref, "full")} />);
  expect(screen.getByRole("heading", { name: title(pick) })).toBeDefined();
  const table = within(screen.getByRole("table", { name: "Accuracy and recall by sign" }));
  const row = table.getByRole("row", { name: /^please /i });
  expect(
    within(row)
      .getAllByRole("cell")
      .slice(0, 2)
      .map((td) => td.textContent),
  ).toEqual([percent(cells[ref].full.recall[2]!), percent(cells[pick].full.recall[2]!)]);
});
