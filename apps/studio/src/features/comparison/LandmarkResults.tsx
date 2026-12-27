import report from "../../../resources/landmarks.json";
import { percent, points } from "./format";
import "./results.css";
import "./landmarks.css";

const { plans, pairs } = report;
const comparisons = [
  {
    id: "image",
    label: "Add the image path",
    before: "A",
    after: "A-image",
    change: pairs["A-image"].A,
  },
  {
    id: "body",
    label: "Track the wrist from the shoulders",
    before: "A",
    after: "A-body",
    change: pairs["A-body"].A,
  },
  {
    id: "frame",
    label: "Change the reference frame",
    before: "A-image",
    after: "A-body",
    change: pairs["A-body"]["A-image"],
  },
] as const;
const names = {
  A: "Hand only",
  "A-image": "Wrist in image",
  "A-body": "Wrist relative to shoulders",
};
const coverageNames = {
  A: "Hand only",
  "A-image": "Image path",
  "A-body": "Shoulder reference",
  "A-arms": "Add arms",
  B: "Both hands",
  C: "Both hands and arms",
  D: "Add head offsets",
  "A-forearm": "Forearm angle",
  "C-distance": "Hand distance",
  "C-torso": "Torso motion",
} satisfies Record<keyof typeof report.support, string>;
type Cohort = "matched" | "full";
type Score = typeof plans.A.matched;

function accuracy(score: Score) {
  return percent(score.correct / (score.count * score.seeds.length));
}

function recall(score: Score, i: number) {
  return score.confusion[i]![i]! / (score.by_sign[i]! * score.seeds.length);
}

function Coverage() {
  return (
    <details className="cost">
      <summary>Coverage for all ten plans</summary>
      <p>Each sign needed 80% usable clips in both splits. Three plans qualified.</p>
      <p>A clip needed at least 10 of 30 complete time points.</p>
      <table aria-label="Usable clips by plan">
        <thead>
          <tr>
            <th>Plan</th>
            <th>Train</th>
            <th>Validation</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(coverageNames).map(([key, name]) => {
            const support = report.support[key as keyof typeof report.support];
            return (
              <tr key={key}>
                <th scope="row">
                  {key} · {name}
                </th>
                <td>{support.train}</td>
                <td>{support.validation}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="note">No validation clips supported the two-hand plan.</p>
    </details>
  );
}

function Timing() {
  return (
    <details className="cost">
      <summary>Training and inference time</summary>
      <table aria-label="CPU time by plan">
        <thead>
          <tr>
            <th>Plan</th>
            <th>Training</th>
            <th>Median</th>
            <th>p95</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(plans).map(([id, { compute }]) => (
            <tr key={id}>
              <th scope="row">{id}</th>
              <td>{compute.training_s.toFixed(1)} s</td>
              <td>{compute.median_ms.toFixed(2)} ms</td>
              <td>{compute.p95_ms.toFixed(2)} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">Training totals three runs. Warmed CPU times exclude tracking.</p>
    </details>
  );
}

function Decision() {
  return (
    <details className="study-notes">
      <summary>Which plans advance?</summary>
      <div>
        <p>
          <strong>{report.shortlist.join(" and ")} advance.</strong>
        </p>
        <p>Both paths tied on matched clips at 97.07% and use the same number of inputs.</p>
        <p>A-body won the planned tiebreaker with the lower median model time.</p>
        <p>A-image needs no pose tracking and scored every clip. The live model is unchanged.</p>
        <a
          href="https://github.com/peterbucci/signlab-platform/blob/main/docs/research/landmarks-results.md"
          target="_blank"
          rel="noreferrer"
        >
          Read the full study on GitHub ↗
        </a>
      </div>
    </details>
  );
}

function link(pair: string, cohort: Cohort) {
  return "#landmarks?pair=" + pair + "&cohort=" + cohort;
}

export default function LandmarkResults({ hash }: { hash: string }) {
  const params = new URLSearchParams(hash.split("?")[1]);
  const pair = comparisons.find((c) => c.id === params.get("pair")) ?? comparisons[0];
  const cohort = params.get("cohort") === "full" ? "full" : "matched";
  const before = plans[pair.before][cohort];
  const after = plans[pair.after][cohort];
  const delta = pair.change[cohort];
  const outcomes = before.count * before.seeds.length;
  const clips = report.matched_train.toLocaleString("en-US");
  const note =
    cohort === "matched"
      ? "All three plans can score these clips."
      : "One Yes clip lacked shoulder data. A-body counts it as a miss in each run.";
  return (
    <>
      <div className="study-heading">
        <div>
          <h1>Landmark study</h1>
          <p>PopSign · Dense + Attention · {clips} training clips · 9 runs</p>
        </div>
        <Decision />
      </div>
      <div className="comparison landmarks">
        <section className="pair-picker">
          <h2>Change in accuracy</h2>
          <p>Choose a comparison. Changes are in percentage points.</p>
          {comparisons.map((c) => {
            const { gains, losses } = c.change[cohort];
            const current = c === pair ? "page" : undefined;
            return (
              <a key={c.id} href={link(c.id, cohort)} aria-current={current}>
                <span>
                  {c.label}
                  <small>
                    {c.before} → {c.after}
                  </small>
                </span>
                <b>{points((gains - losses) / outcomes)}</b>
              </a>
            );
          })}
        </section>
        <section className="analysis" aria-label="Landmark comparison">
          <nav aria-label="Validation clips">
            <a
              href={link(pair.id, "matched")}
              aria-current={cohort === "matched" ? "page" : undefined}
            >
              Matched clips ({plans.A.matched.count})
            </a>
            <a href={link(pair.id, "full")} aria-current={cohort === "full" ? "page" : undefined}>
              Full set ({plans.A.full.count})
            </a>
          </nav>
          <div className="report" tabIndex={0} role="region" aria-label="Research report">
            <div className="pair-scores">
              <div>
                {names[pair.before]}
                <b>{accuracy(before)}</b>
              </div>
              <div>
                {names[pair.after]}
                <b>{accuracy(after)}</b>
              </div>
            </div>
            <p>
              {pair.after} fixed {delta.gains} errors and introduced {delta.losses}.
            </p>
            <p>
              It won {delta.wins} of {before.seeds.length} runs against {pair.before}.
            </p>
            <h2>Recall by sign</h2>
            <table aria-label="Recall by sign">
              <thead>
                <tr>
                  <th>Sign</th>
                  <th>{pair.before}</th>
                  <th>{pair.after}</th>
                  <th>Change (pp)</th>
                </tr>
              </thead>
              <tbody>
                {report.labels.map((sign, i) => {
                  const base = recall(before, i);
                  const next = recall(after, i);
                  const change = next - base;
                  // Fixed axis of five percentage points on each side across all comparisons.
                  const width = Math.min(50, Math.abs(change) * 1000) + "%";
                  return (
                    <tr key={sign}>
                      <th scope="row">
                        {sign}
                        <small>{before.by_sign[i]} clips</small>
                      </th>
                      <td>{percent(base)}</td>
                      <td>{percent(next)}</td>
                      <td>
                        <div className="change" data-loss={change < 0}>
                          <span aria-hidden="true">
                            <i style={{ width }} />
                          </span>
                          {points(change)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="note">{note} Each clip contributes once per seed.</p>
            <Coverage />
            <Timing />
          </div>
        </section>
      </div>
    </>
  );
}
