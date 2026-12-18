import { useState, type PointerEvent } from "react";
import histories from "../../../resources/curves.json";
import { percent, seeds, type Model } from "./study";
import "./curves.css";

type Epoch = {
  epoch: number;
  accuracy: number;
  val_accuracy: number;
  loss: number;
  val_loss: number;
};
const curves: Record<string, Record<string, Epoch[]>> = histories;

type Props = {
  models: readonly Model[];
  seed: number;
  onSeed: (seed: number) => void;
};

export function Curves({ models, seed, onSeed }: Props) {
  const [loss, setLoss] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [cursor, setCursor] = useState<number>();
  // Epoch 4 is the earliest selected checkpoint in this study.
  const first = zoom ? 4 : 1;
  const runs = models.map(({ id, name, color, compute }) => ({
    name,
    color,
    rows: curves[id]?.[seed]?.slice(first - 1) ?? [],
    saved: compute.find((run) => run.seed === seed)?.best_epoch,
  }));
  const last = Math.max(...runs.map(({ rows }) => rows.length + first - 1));
  const epoch = Math.max(first, Math.min(cursor ?? runs[0]?.saved ?? first, last));
  const training = loss ? "loss" : "accuracy";
  const validation = loss ? "val_loss" : "val_accuracy";
  const format = (value: number) => (loss ? value.toFixed(4) : percent(value));
  const values = runs.map((run) => ({ ...run, point: run.rows[epoch - first] }));
  const description = values.map(({ name, point }) =>
    point
      ? `${name} validation ${format(point[validation])}, training ${format(point[training])}`
      : `${name} ended`,
  );

  // Shared axes keep all 21 runs comparable, including after zooming in.
  const maximum = loss ? (zoom ? 0.75 : 1.6) : 1;
  const minimum = !loss && zoom ? 0.75 : 0;
  const levels = zoom ? [0, 20, 40, 60, 80, 100] : [0, 25, 50, 75, 100];
  const x = (index: number) => (100 * (index - first)) / (last - first);
  const y = (value: number) => (100 * (maximum - value)) / (maximum - minimum);
  const ticks = [
    first,
    ...[5, 10, 15, 20, 25].filter((i) => i >= first + 4 && i <= last - 4),
    last,
  ];
  function inspect(event: PointerEvent<SVGSVGElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (!width) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - left) / width));
    setCursor(first + Math.round(fraction * (last - first)));
  }

  return (
    <div className="curves">
      <div className="curve-controls">
        <h2>Learning curves</h2>
        <div role="group" aria-label="Metric">
          <button aria-pressed={!loss} onClick={() => setLoss(false)}>
            Accuracy
          </button>
          <button aria-pressed={loss} onClick={() => setLoss(true)}>
            Loss
          </button>
        </div>
        <label>
          Seed
          <select value={seed} onChange={(event) => onSeed(Number(event.target.value))}>
            {seeds.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      {!runs.length || runs.some(({ rows }) => rows.length < 2) ? (
        <p role="status">Learning curves are unavailable for this selection.</p>
      ) : (
        <>
          <div className="curve-key">
            <span>Validation</span>
            <span>Training</span>
            <span>Saved checkpoint</span>
            <button className="curve-zoom" onClick={() => setZoom(!zoom)}>
              {zoom ? "Show all epochs" : "Zoom from epoch 4"}
            </button>
          </div>
          <div className="curve-plot">
            <svg
              role="img"
              aria-label={`Validation and training ${training} by epoch for seed ${seed}. Use the slider to inspect values.`}
              width="100%"
              height="100%"
              onPointerMove={inspect}
              onPointerDown={inspect}
            >
              {levels.map((level) => (
                <g key={level}>
                  <line x2="100%" y1={level + "%"} y2={level + "%"} stroke="var(--edge)" />
                  <text x="-9" y={level + "%"} dy=".35em" textAnchor="end">
                    {loss
                      ? (((100 - level) * maximum) / 100).toFixed(zoom ? 2 : 1)
                      : 100 - level * (maximum - minimum) + "%"}
                  </text>
                </g>
              ))}
              {ticks.map((tick) => (
                <text key={tick} x={x(tick) + "%"} y="100%" dy="1.65em" textAnchor="middle">
                  {tick}
                </text>
              ))}
              <line
                x1={x(epoch) + "%"}
                x2={x(epoch) + "%"}
                y2="100%"
                stroke="#70858f"
                strokeDasharray="3 3"
              />
              <svg
                aria-hidden="true"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                overflow="visible"
              >
                {([training, validation] as const).map((key) =>
                  runs.map(({ name, color, rows }) => (
                    <polyline
                      key={name + key}
                      points={rows.map((row) => `${x(row.epoch)},${y(row[key])}`).join(" ")}
                      fill="none"
                      stroke={color}
                      vectorEffect="non-scaling-stroke"
                      strokeWidth={key === training ? 1.5 : 2.5}
                      strokeDasharray={key === training ? "5 4" : undefined}
                      strokeLinejoin="round"
                    />
                  )),
                )}
              </svg>
              {values.map(({ name, color, rows, saved, point }) => {
                const checkpoint = saved && rows[saved - first];
                return (
                  <g key={name} stroke={color}>
                    {checkpoint && (
                      <circle
                        cx={x(checkpoint.epoch) + "%"}
                        cy={y(checkpoint[validation]) + "%"}
                        r="5"
                        strokeWidth="2"
                        fill="white"
                      />
                    )}
                    {point && (
                      <circle
                        cx={x(epoch) + "%"}
                        cy={y(point[validation]) + "%"}
                        r="2.5"
                        fill={color}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
            <input
              type="range"
              aria-label="Inspect epoch"
              aria-valuetext={`Epoch ${epoch} of ${last}. ${description.join(". ")}`}
              min={first}
              max={last}
              value={epoch}
              onChange={(event) => setCursor(event.target.valueAsNumber)}
            />
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">Epoch {epoch}</th>
                <th scope="col">Saved</th>
                <th scope="col">Validation</th>
                <th scope="col">Training</th>
              </tr>
            </thead>
            <tbody>
              {values.map(({ name, color, saved, point }) => (
                <tr key={name}>
                  <th scope="row">
                    <span style={{ background: color }} />
                    {name}
                  </th>
                  <td>{saved ?? "—"}</td>
                  {point ? (
                    <>
                      <td>{format(point[validation])}</td>
                      <td>{format(point[training])}</td>
                    </>
                  ) : (
                    <td colSpan={2}>Run ended</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p>Each run saved the first epoch with its highest validation accuracy.</p>
        </>
      )}
    </div>
  );
}
