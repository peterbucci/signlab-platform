import { percent, points } from "./format";
import {
  cells,
  difference,
  gridLink,
  input,
  labels,
  trainingClips,
  matrix,
  model,
  nominees,
  rank,
  selection,
  title,
  type Choice,
  type Cell,
} from "./grid";
import "./results.css";
import "./grid.css";

function StudyNotes() {
  return (
    <details className="study-notes">
      <summary>Which combinations advance?</summary>
      <div>
        <p>
          Dense + Attention with the hand alone stays as the fallback. Each challenger needed at
          least one point of improvement on matched clips, two seed wins, no loss overall on the
          full set and at most two points of recall lost on any sign in either set.
        </p>
        <p>
          Within a quarter point of the best qualifying score, we preferred fewer trackers, then
          fewer parameters, then faster median inference.
        </p>
        <p>
          Validation guided checkpoint selection and comparison. The live recognizer is unchanged.
        </p>
        <a
          href="https://github.com/peterbucci/signlab-platform/blob/main/docs/research/classifiers-by-inputs-results.md"
          target="_blank"
          rel="noreferrer"
        >
          Read the full study on GitHub ↗
        </a>
      </div>
    </details>
  );
}

type Selection = ReturnType<typeof selection>;

function Matrix({ pick, reference, set }: Selection) {
  const changed = matrix.some((row) => new Set(row.map((id) => rank(id, set))).size > 1);
  return (
    <section>
      <h2>Validation accuracy</h2>
      <p>
        {changed
          ? "Model rankings change with the inputs."
          : "The models keep the same ranking across inputs."}{" "}
        Choose a score. Its reference is outlined.
      </p>
      <table className="grid-scores" aria-label="Accuracy and rank by input">
        <thead>
          <tr>
            <th>Model</th>
            {matrix[0]!.map((id) => (
              <th key={id} scope="col">
                {input(id)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row) => (
            <tr key={row[0]}>
              <th scope="row">{model(row[0]!)}</th>
              {row.map((id) => {
                const place = rank(id, set);
                return (
                  <td key={id}>
                    <a
                      href={gridLink(id, id === pick ? reference : pick, set)}
                      aria-current={id === pick ? "true" : undefined}
                      data-best={place === 1}
                      data-reference={id === reference}
                    >
                      <span className="sr-only">
                        {title(id)}
                        {id === reference ? " reference " : " "}
                      </span>
                      {percent(cells[id][set].accuracy)}
                      <small>Rank {place}</small>
                    </a>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">
        Both paths add wrist movement. The image path uses the camera frame. The body path uses the
        shoulders.
      </p>
      <h3>Selected for further testing</h3>
      {nominees.map((name) => (
        <div key={name}>{name}</div>
      ))}
    </section>
  );
}

function Details({ pick, reference, set }: Selection) {
  const row = (label: string, get: (cell: Cell) => string | number) => (
    <tr>
      <th scope="row">{label}</th>
      <td>{get(cells[reference])}</td>
      <td>{get(cells[pick])}</td>
    </tr>
  );
  const columns = (
    <thead>
      <tr>
        <th>Measure</th>
        <th>Reference</th>
        <th>Selected</th>
      </tr>
    </thead>
  );
  const confused = (truth: string, guess: string) =>
    row(
      truth + " → " + guess,
      (x) => x[set].confusion[labels.indexOf(truth)]![labels.indexOf(guess)]!,
    );
  return (
    <>
      <details className="cost">
        <summary>Accuracy by seed</summary>
        <table aria-label="Accuracy by seed">
          {columns}
          <tbody>
            {cells[pick][set].seeds.map(({ seed }, i) => (
              <tr key={seed}>
                <th scope="row">Seed {seed}</th>
                <td>{percent(cells[reference][set].seeds[i]!.accuracy)}</td>
                <td>{percent(cells[pick][set].seeds[i]!.accuracy)}</td>
              </tr>
            ))}
            {row("Std. deviation", (x) => (100 * x[set].accuracy_sd).toFixed(2) + " pp")}
          </tbody>
        </table>
        <p className="note">
          Each seed changes the starting weights and training order. The clips stay the same.
        </p>
      </details>
      <details className="cost">
        <summary>Confusions and misses</summary>
        <table aria-label="Confusions and misses">
          {columns}
          <tbody>
            {confused("hello", "thank you")}
            {confused("thank you", "hello")}
            {confused("please", "thank you")}
            {row("Missing input", (x) => x[set].misses)}
          </tbody>
        </table>
        <p className="note">
          Each arrow goes from the true sign to the prediction. Counts include one prediction or
          miss per clip per seed.
        </p>
      </details>
      <details className="cost">
        <summary>Coverage, training and CPU timing</summary>
        <table aria-label="Cost and coverage">
          {columns}
          <tbody>
            {row("Clips scored", (x) => x.coverage.available + " / " + x.coverage.count)}
            {row("Training time", (x) => (x.compute.training_ms / 1000).toFixed(1) + " s")}
            {row("Median", (x) => x.compute.median_ms.toFixed(2) + " ms")}
            {row("95th percentile", (x) => x.compute.p95_ms.toFixed(2) + " ms")}
            {row("Parameters", (x) => x.compute.parameters.toLocaleString("en-US"))}
            {row("Peak memory", (x) => (x.compute.peak_bytes / 2 ** 20).toFixed(1) + " MiB")}
          </tbody>
        </table>
        <p className="note">
          Coverage uses the full validation set. Training totals all seeds. Warmed model times on a
          shared CPU exclude tracking.
        </p>
      </details>
    </>
  );
}

function Compare({ selected }: { selected: Selection }) {
  const { pick, reference, set, sameInput, sameModel } = selected;
  const a = cells[reference][set];
  const b = cells[pick][set];
  const { gains, losses, wins } = difference(selected);
  const option = (id: Choice) => (
    <option value={id} key={id}>
      {title(id)}
    </option>
  );
  return (
    <section>
      <h2>{title(pick)}</h2>
      <label>
        Compare with
        <select
          value={reference}
          onChange={(e) => {
            window.location.hash = gridLink(pick, e.target.value as Choice, set);
          }}
        >
          <optgroup label="Same model">{sameModel.map(option)}</optgroup>
          <optgroup label="Same inputs">{sameInput.map(option)}</optgroup>
        </select>
      </label>
      <div className="grid-delta" role="status">
        <b>{points(b.accuracy - a.accuracy)} pp</b>
        <span>
          {gains} errors fixed · {losses} introduced · {wins} of {b.seeds.length} seeds won
        </span>
      </div>
      <table aria-label="Accuracy and recall by sign">
        <thead>
          <tr>
            <th>Measure</th>
            <th>Reference</th>
            <th>Selected</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Accuracy</th>
            <td>{percent(a.accuracy)}</td>
            <td>{percent(b.accuracy)}</td>
            <td>{points(b.accuracy - a.accuracy)}</td>
          </tr>
          {labels.map((label, i) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{percent(a.recall[i]!)}</td>
              <td>{percent(b.recall[i]!)}</td>
              <td>{points(b.recall[i]! - a.recall[i]!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">Each sign shows recall. Changes are in percentage points (pp).</p>
      <Details {...selected} />
    </section>
  );
}

export default function GridResults({ hash }: { hash: string }) {
  const selected = selection(hash);
  const { pick, reference, set } = selected;
  const cell = cells[pick];
  return (
    <>
      <div className="study-heading">
        <div>
          <h1>Models × inputs</h1>
          <p>
            PopSign · {trainingClips.toLocaleString("en-US")} shared training clips ·{" "}
            {Object.keys(cells).length * cell.matched.seeds.length} runs
          </p>
        </div>
        <StudyNotes />
      </div>
      <div className="grid-study">
        <nav aria-label="Validation clips" className="study-links">
          {(["matched", "full"] as const).map((mode) => (
            <a
              key={mode}
              aria-current={mode === set ? "page" : undefined}
              href={gridLink(pick, reference, mode)}
            >
              {mode === "matched" ? "Matched clips" : "Full set"} ({cell[mode].count})
            </a>
          ))}
        </nav>
        <p>
          {set === "matched"
            ? "Every combination can score these clips."
            : "The body path misses one Yes clip in each run because shoulder data was unavailable."}
        </p>
        <div className="grid-panels">
          <Matrix {...selected} />
          <Compare selected={selected} />
        </div>
      </div>
    </>
  );
}
