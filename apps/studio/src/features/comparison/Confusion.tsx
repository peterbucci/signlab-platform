import { Counts } from "./Counts";
import counts from "../../../resources/confusion.json";
import { Key } from "./Metrics";
import {
  type Model,
  type Mode,
  type Selection,
  modes,
  seeds,
  signs,
  sum,
  selectResults,
} from "./study";

function matrixFor(model: Model, seed?: number) {
  const matrices: Record<number, number[][]> = counts[model.id];
  if (seed !== undefined) return matrices[seed];
  return signs.map((_, i) =>
    signs.map((_, j) => sum(Object.values(matrices).map((matrix) => matrix[i]?.[j] ?? 0))),
  );
}

function Matrix({ model, mode, seed }: { model: Model; mode: Mode; seed?: number }) {
  const matrix = matrixFor(model, seed);
  if (!matrix) return <p role="status">No confusion counts available for this run.</p>;
  return <Counts matrix={matrix} mode={mode} signs={signs} caption={<Key model={model} />} />;
}

export default function Confusion({ selected }: { selected: Selection }) {
  const { models, seed, mode, pooled } = selected;
  return (
    <>
      <h2>Confusion matrix</h2>
      <p>
        Rows show the true sign. Columns show the prediction. The diagonal counts correct answers.
      </p>
      <div className="matrix-controls">
        <label>
          Show
          <select
            value={mode}
            onChange={(e) => selectResults({ ...selected, mode: e.target.value as Mode })}
          >
            {Object.entries(modes).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Run
          <select
            value={pooled ? "all" : seed}
            onChange={(e) => {
              const value = e.target.value;
              selectResults({
                ...selected,
                pooled: value === "all",
                seed: value === "all" ? seed : Number(value),
              });
            }}
          >
            <option value="all">All seeds</option>
            {seeds.map((s) => (
              <option value={s} key={s}>
                Seed {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="note">
        {pooled
          ? "2,082 predictions per model across three runs of the same 694 clips."
          : "694 predictions per model."}
        {mode === "columns" && " Each column adds up to 100% before rounding."}
        {mode === "rows" && " Each row adds up to 100% before rounding."}
      </p>
      {models.map((m) => (
        <Matrix key={m.id} model={m} mode={mode} seed={pooled ? undefined : seed} />
      ))}
    </>
  );
}
