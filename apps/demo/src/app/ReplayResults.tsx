import { useState, type ReactNode } from "react";

import { scoreTolerance, type ReplayReport } from "../accuracy/diagnosticReplay";
import { gestures, type Cue, type Gesture } from "../accuracy/guidedTest";
import { modelNames, type ModelId } from "../modelBundle/comparisonModels";
import { prompts } from "./prompts";

function Table({
  name,
  columns,
  children,
}: {
  name: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={name}>
      <table aria-label={name}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function label(cue: Cue) {
  if (cue === "idle") return "Idle";
  if (cue === "movement") return "Unrelated motion";
  return prompts[cue][0];
}

function counts(ids: number[]) {
  return ids.length ? ids.length + " (" + ids.map((n) => "#" + n).join(", ") + ")" : "0";
}

function Matches({ report }: { report: ReplayReport }) {
  if (!report.pairs.length) return null;
  return (
    <section className="panel">
      <h2>Matched sign attempts</h2>
      <p className="tip">
        An improvement means only the second model was correct. A regression means only the first
        was correct. Numbers in parentheses identify the prompts.
      </p>
      <Table
        name="Model comparisons"
        columns={["First model", "Second model", "Matched", "Improvements", "Regressions"]}
      >
        {report.pairs.map((pair) => (
          <tr key={pair.baseline + pair.candidate}>
            <th scope="row">{modelNames[pair.baseline]}</th>
            <td>{modelNames[pair.candidate]}</td>
            <td>{pair.matched}</td>
            <td className="attempt-ids">{counts(pair.improvements)}</td>
            <td className="attempt-ids">{counts(pair.regressions)}</td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

function prediction(value: { label: Gesture | null; score: number | null } | undefined) {
  if (!value) return "—";
  if (!value.label || value.score === null) return "No label";
  return label(value.label) + " · " + value.score.toFixed(6);
}

function AttemptRows({ report, id }: { report: ReplayReport; id: ModelId }) {
  return (
    <>
      <Table
        name="First scores"
        columns={["Attempt", "Prompt", "Captured first", "Replay first", "Extra", "Notes"]}
      >
        {report.attempts.map((a) => {
          const original = a.captured.find((o) => o.modelId === id);
          const current = a.clips
            .find((c) => !c.exclusion)
            ?.predictions.find((p) => p.modelId === id);
          const isControl = a.cue === "idle" || a.cue === "movement";
          const empty = isControl ? "Quiet" : "Missed";
          const notes = a.clips
            .filter((c) => c.exclusion)
            .map((c) => "#" + c.first + " · " + c.exclusion);
          if (a.truncated) notes.push("Truncated window");
          if (!a.clips.length) notes.push("No finalized clip");
          return (
            <tr key={a.number}>
              <th scope="row">#{a.number}</th>
              <td>{label(a.cue)}</td>
              <td>{original && !original.label ? empty : prediction(original)}</td>
              <td>{a.excluded ? "Excluded" : current ? prediction(current) : empty}</td>
              <td>
                {isControl || a.excluded ? "—" : Math.max(0, (a.labels.get(id)?.length ?? 0) - 1)}
              </td>
              <td>{notes.join(" · ") || "—"}</td>
            </tr>
          );
        })}
      </Table>
      <details>
        <summary>Clip boundaries and score checks</summary>
        <Table
          name="Clip checks"
          columns={["Attempt", "Frame IDs", "Captured", "Replay", "Check", "Offline inference"]}
        >
          {report.attempts.flatMap((a) =>
            a.clips.map((c) => {
              const result = c.predictions.find((p) => p.modelId === id);
              return (
                <tr key={a.number + "-" + c.first}>
                  <th scope="row">#{a.number}</th>
                  <td>
                    {c.first}–{c.last}
                  </td>
                  <td>{prediction(result?.saved)}</td>
                  <td>{prediction(result)}</td>
                  <td>
                    {result?.reproduced == null ? (
                      (c.exclusion ?? "No saved score")
                    ) : result.reproduced ? (
                      "Match"
                    ) : (
                      <strong>Changed</strong>
                    )}
                  </td>
                  <td>{result ? result.inferenceMs.toFixed(3) + " ms" : "—"}</td>
                </tr>
              );
            }),
          )}
        </Table>
      </details>
    </>
  );
}

export function ReplayResults({ report }: { report: ReplayReport }) {
  const [index, setIndex] = useState(0);
  const row = report.models[index]!;
  const { attempts, signs, idle, movement, missing } = report;
  const excluded = attempts.filter(
    (a) => a.excluded && a.cue !== "idle" && a.cue !== "movement",
  ).length;
  const changed = report.models.reduce((n, m) => n + m.compared - m.reproduced, 0);
  return (
    <>
      <section className="panel">
        <h2>Offline replay</h2>
        <p className="tip" role="status">
          {report.session ? "Session totals" : "Prompts in this file"} · {signs} sign attempts ·{" "}
          {idle} idle checks · {movement} unrelated motion checks. {missing} unrecorded ·{" "}
          {report.incomplete} incomplete clips · {excluded} signs excluded from scoring.
        </p>
        {!!report.unavailable.length && (
          <p className="warning">
            Missing local models · {report.unavailable.map((id) => modelNames[id]).join(", ")}
          </p>
        )}
        {!!changed && (
          <p className="warning">
            {changed} replay predictions differ from the capture. See clip checks below.
          </p>
        )}
        <Table
          name="Replay by model"
          columns={[
            "Model",
            "Correct",
            "Wrong",
            "Missed",
            "Extra",
            "Reproduced",
            "Median inference",
          ]}
        >
          {report.models.map((m) => (
            <tr key={m.modelId}>
              <th scope="row">{modelNames[m.modelId]}</th>
              <td>
                <b>{m.correct}</b>
              </td>
              <td>{m.wrong}</td>
              <td>{m.missed}</td>
              <td>{m.extra}</td>
              <td>{m.compared ? m.reproduced + " / " + m.compared : "—"}</td>
              <td>{m.timing.median === null ? "—" : m.timing.median.toFixed(3) + " ms"}</td>
            </tr>
          ))}
        </Table>
        <p className="tip">
          Only the first visible label scores. Later guesses count as extras. Reproduced clips match
          the saved label and score within {scoreTolerance}. Offline inference measures each model
          call and excludes tracking and preprocessing.
        </p>
      </section>
      <Matches report={report} />
      <section className="panel">
        <div className="row">
          <h2>Sign confusion</h2>
          <label className="model-picker">
            Inspect model
            <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {report.models.map((m, i) => (
                <option key={m.modelId} value={i}>
                  {modelNames[m.modelId]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="tip">
          Rows show the requested sign. Columns show the first replay prediction. The shaded
          diagonal counts correct answers.
        </p>
        <Table
          name="Confusion by sign"
          columns={["Prompt", "Total", ...gestures.map(label), "Missed", "Extra", "Excluded"]}
        >
          {row.bySign.map((g, i) => (
            <tr key={g.gesture}>
              <th scope="row">{label(g.gesture)}</th>
              <td>{report.bySign[i]!.total}</td>
              {gestures.map((p) => (
                <td key={p} className={p === g.gesture ? "correct" : undefined}>
                  {g.predictions[p]}
                </td>
              ))}
              <td>{g.missed}</td>
              <td>{g.extra}</td>
              <td>{report.bySign[i]!.total - g.attempts}</td>
            </tr>
          ))}
        </Table>
        <p className="tip">
          Excluded includes unrecorded signs and missing first inputs.{" "}
          {row.captured ? (
            <>
              The original recording had {row.captured.correct} correct, {row.captured.missed}{" "}
              missed and {row.captured.extra} extra predictions for this model.
            </>
          ) : (
            "This model was absent from the recording."
          )}
        </p>
        <h3>False activations</h3>
        <Table
          name="No-sign checks"
          columns={["Prompt", "Total", "Captured activations", "Replay activations"]}
        >
          {(["idle", "movement"] as const).map((cue) => (
            <tr key={cue}>
              <th scope="row">{label(cue)}</th>
              <td>{report[cue]}</td>
              <td>{row.captured?.[cue] ?? "—"}</td>
              <td>{row[cue]}</td>
            </tr>
          ))}
        </Table>
        <p className="tip">
          Every visible prediction during a recorded no-sign check counts. Incomplete clips cannot
          be replayed.
        </p>
        <h3>First scores by attempt</h3>
        <AttemptRows report={report} id={row.modelId} />
      </section>
    </>
  );
}
