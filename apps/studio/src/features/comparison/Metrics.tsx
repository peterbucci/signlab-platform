import { type Model, percent, points, signs, study, sum } from "./study";

interface Comparison {
  models: readonly Model[];
}

export function Key({ model }: { model: Model }) {
  return (
    <span className="model-key">
      <i style={{ backgroundColor: model.color }} />
      {model.name}
    </span>
  );
}

function Legend({ models }: Comparison) {
  return (
    <div className="legend">
      {models.map((m) => (
        <Key model={m} key={m.id} />
      ))}
    </div>
  );
}

export function Recall({ models }: Comparison) {
  return (
    <>
      <h2>Recall by sign</h2>
      <p>How often did each model recognize the intended sign?</p>
      <Legend models={models} />
      <div className="recall-plot">
        <div className="recall-axis" aria-hidden="true">
          <span>85%</span>
          <span>90%</span>
          <span>95%</span>
          <span>100%</span>
        </div>
        {signs.map((sign, index) => (
          <div className="recall-row" key={sign}>
            <b>{sign}</b>
            <div className="recall-lines">
              {models.map((m) => {
                const value = m.recall[index];
                if (value === undefined) return null;
                return (
                  <div key={m.id} className="recall-line">
                    <span className="dot-track" aria-hidden="true">
                      <i
                        style={{
                          backgroundColor: m.color,
                          left: ((value - 0.85) / 0.15) * 100 + "%",
                        }}
                      />
                    </span>
                    <span className="score" style={{ color: m.color }}>
                      <span className="sr-only">{m.name} </span>
                      {percent(value)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="note">
        Each score averages the same clips across three training seeds. Open Confusion to see which
        signs were mixed up.
      </p>
    </>
  );
}

export function SeedComparison({ models }: Comparison) {
  return (
    <>
      <h2>Matched seeds</h2>
      <p>
        Each seed starts a fresh training run. Compare predictions against Dense + Attention trained
        with the same seed.
      </p>
      {models.map((m) => (
        <div key={m.id} className="model-group">
          <h3>
            <Key model={m} />
            <span>{m.id === study.reference ? "Reference" : points(m.delta) + " pts"}</span>
          </h3>
          <p>
            {m.encoder} · {m.id}
          </p>
          <table aria-label={m.name + " validation by seed"}>
            <thead>
              <tr>
                <th>Seed</th>
                <th>Correct</th>
                <th>Accuracy</th>
                <th>Gains</th>
                <th>Losses</th>
              </tr>
            </thead>
            <tbody>
              {m.seeds.map((run) => (
                <tr key={run.seed}>
                  <th scope="row">{run.seed}</th>
                  <td>{Math.round(run.accuracy * study.counts.validation)}</td>
                  <td>{percent(run.accuracy)}</td>
                  <td>{run.gains}</td>
                  <td>{run.losses}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {m.id !== study.reference && (
            <p className="note">
              {m.wins} of 3 seeds beat Dense.{" "}
              {m.recall_guard
                ? "All signs stayed within the recall limit."
                : "Recall dropped by more than two points for at least one sign."}
            </p>
          )}
        </div>
      ))}
      <p className="note">
        Gains count Dense errors the model fixed. Losses count correct Dense predictions the model
        missed. Each run used 694 clips.
      </p>
    </>
  );
}

export function Performance({ models }: Comparison) {
  const max = Math.max(...models.map((m) => m.p95_ms));
  return (
    <>
      <h2>CPU inference time</h2>
      <p>Time to classify one clip in Keras after warm-up. Lower is faster.</p>
      <div className="latency-plot">
        {models.map((m) => (
          <div key={m.id}>
            <Key model={m} />
            <div className="latency-row">
              <div aria-hidden="true" className="latency-track">
                <div
                  style={{ width: (m.p95_ms / max) * 100 + "%", backgroundColor: m.color + "36" }}
                >
                  <div
                    style={{
                      width: (m.median_ms / m.p95_ms) * 100 + "%",
                      backgroundColor: m.color,
                    }}
                  />
                </div>
              </div>
              <span>
                {m.median_ms.toFixed(2)} / {m.p95_ms.toFixed(2)} ms
              </span>
            </div>
          </div>
        ))}
      </div>
      <p className="note">
        Solid bars show the median. The lighter end marks the 95th percentile across 2,082 calls.
        These times exclude tracking, preprocessing and the browser.
      </p>
      <h3>Training cost</h3>
      {models.map((m) => (
        <details key={m.id} className="cost">
          <summary>
            <Key model={m} /> · {m.trainable_parameters.toLocaleString("en-US")} parameters ·{" "}
            {sum(m.compute.map((r) => r.training_seconds)).toFixed(1)} s fit
          </summary>
          <table aria-label={m.name + " training cost"}>
            <thead>
              <tr>
                <th>Seed</th>
                <th>Fit (s)</th>
                <th>CPU (s)</th>
                <th>Wall (s)</th>
                <th>Peak (MiB)</th>
              </tr>
            </thead>
            <tbody>
              {m.compute.map((r) => (
                <tr key={r.seed}>
                  <th scope="row">{r.seed}</th>
                  <td>{r.training_seconds.toFixed(1)}</td>
                  <td>{r.cpu_seconds.toFixed(1)}</td>
                  <td>{r.wall_seconds.toFixed(1)}</td>
                  <td>{Math.round(r.peak_bytes / 2 ** 20)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            Largest checkpoint including optimizer state ·{" "}
            {Math.round(Math.max(...m.compute.map((r) => r.size_bytes)) / 1024)} KiB
          </p>
        </details>
      ))}
      <p className="note">
        Fit totals cover three runs per model. All measurements used an Intel Core i9-14900HX on
        Windows with two compute threads.
      </p>
    </>
  );
}

export function Replay({ models }: Comparison) {
  const { signs: count, controls } = study.replay;
  return (
    <>
      <h2>Guided replay</h2>
      <p>
        One signer repeated five signs ten times each. This previously reviewed session was replayed
        after model selection. Only the first guess counted.
      </p>
      {models.map((m) => {
        const runs = Object.entries(m.replay);
        const mean = sum(runs.map(([, run]) => run.correct)) / (count * runs.length);
        return (
          <div key={m.id} className="model-group">
            <h3>
              <Key model={m} />
              <span>{percent(mean)}</span>
            </h3>
            <table aria-label={m.name + " replay out of 50 prompts"}>
              <thead>
                <tr>
                  <th>Seed</th>
                  <th>Correct</th>
                  <th>Wrong</th>
                  <th>Missed</th>
                  <th>Extra</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(([seed, r]) => (
                  <tr key={seed}>
                    <th scope="row">{seed}</th>
                    <td>{r.correct}</td>
                    <td>{r.wrong}</td>
                    <td>{r.missed}</td>
                    <td>{r.extra}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      <p className="note">
        All runs shared the same detector boundaries. It triggered {controls.idle.activations} times
        during {controls.idle.prompts} idle prompts and {controls.movement.activations} times during{" "}
        {controls.movement.prompts} movement prompts. These results cannot establish live accuracy.
      </p>
    </>
  );
}
