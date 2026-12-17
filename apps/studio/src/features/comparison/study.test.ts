import { expect, test } from "vitest";
import counts from "../../../resources/confusion.json";
import histories from "../../../resources/curves.json";
import { models, resultsLink, seeds, selection, signs, study, sum } from "./study";

test("bookmarked filters round-trip and invalid selections cannot introduce unknown experiments", () => {
  const selected = selection(
    "#results?models=gru-v1,tcn-439-v1,gru-v1&view=confusion&seed=43&mode=columns&pool=single",
  );
  expect(selected.models.map((m) => m.name)).toEqual(["TCN", "GRU"]);
  expect(selection(resultsLink(selected))).toEqual(selected);
  expect(selection("#results?view=constructor&models=legacy&seed=1&mode=__proto__")).toEqual(
    selection("#results"),
  );
  expect(selection("#results?models=" + models.map((m) => m.id).join(",")).models).toHaveLength(4);
});

test("the three exports agree with each other and the published validation and replay counts", () => {
  expect(study.protocol_sha256).toBe(
    "c244405fa8c74871ef21eadcf329e704a427fe38ea9ee3c58907a0a8a51d0732",
  );
  expect(study.reference).toBe("dense-459-v1");
  expect(study.scope).toBe("development-only");
  expect(signs).toEqual(["Hello", "No", "Please", "Thank you", "Yes"]);
  expect(models.map((m) => [m.name, m.correct])).toEqual([
    ["Mamba", 2010],
    ["Dense + Attention", 2009],
    ["CNN + Transformer", 2004],
    ["TCN", 2004],
    ["Transformer", 2003],
    ["LSTM", 1998],
    ["GRU", 1965],
  ]);
  let epochs = 0;
  for (const model of models) {
    const grid: Record<number, number[][]> = counts[model.id];
    const curves: Record<number, { epoch: number; val_accuracy: number }[]> = histories[model.id];
    expect(model.seeds.map((run) => run.seed)).toEqual(seeds);
    const support = [139, 143, 146, 132, 134];
    const correctBySign = support.map(() => 0);
    for (const run of model.seeds) {
      const matrix = grid[run.seed] ?? [];
      const curve = curves[run.seed] ?? [];
      const cost = model.compute.find((c) => c.seed === run.seed);
      expect(matrix.map(sum)).toEqual(support);
      const diagonal = matrix.map((row, i) => row[i] ?? 0);
      diagonal.forEach((value, i) => {
        correctBySign[i] = (correctBySign[i] ?? 0) + value;
      });
      expect(sum(diagonal) / study.counts.validation).toBeCloseTo(run.accuracy, 12);
      expect((run.gains - run.losses) / study.counts.validation).toBeCloseTo(run.delta, 12);
      expect(curve.length).toBe(cost?.epochs);
      expect(Math.max(...curve.map((row) => row.val_accuracy))).toBe(run.accuracy);
      expect(curve.find((row) => row.val_accuracy === run.accuracy)?.epoch).toBe(cost?.best_epoch);
      epochs += curve.length;
    }
    expect(sum(correctBySign)).toBe(model.correct);
    support.forEach((n, i) =>
      expect(model.recall[i]).toBeCloseTo((correctBySign[i] ?? 0) / (3 * n), 12),
    );
    for (const run of Object.values(model.replay)) {
      expect(run.correct + run.wrong + run.missed).toBe(50);
      expect(run.extra).toBe(3);
    }
  }
  expect(epochs).toBe(469);
});
