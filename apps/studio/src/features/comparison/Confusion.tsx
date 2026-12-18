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
  const rows = matrix.map(sum);
  const columns = signs.map((_, i) => sum(matrix.map((row) => row[i] ?? 0)));
  return (
    <table className="matrix">
      <caption>
        <Key model={model} />
      </caption>
      <thead>
        <tr>
          <th scope="col">True ↓</th>
          {signs.map((sign) => (
            <th scope="col" key={sign}>
              {sign}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.map((row, i) => (
          <tr key={i}>
            <th scope="row">{signs[i]}</th>
            {row.map((n, j) => {
              const total = mode === "columns" ? columns[j] : rows[i];
              const fraction = total ? n / total : 0;
              const label = mode === "counts" ? n : total ? (100 * fraction).toFixed(1) + "%" : "—";
              const description =
                signs[i] + " predicted as " + signs[j] + " · " + n + " of " + total;
              return (
                <td
                  key={j}
                  title={description}
                  className={i === j ? "correct-cell" : undefined}
                  style={
                    i !== j && n
                      ? {
                          backgroundColor:
                            "rgba(227, 126, 51, " + Math.min(0.52, 0.1 + fraction * 5) + ")",
                        }
                      : undefined
                  }
                >
                  {label}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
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
