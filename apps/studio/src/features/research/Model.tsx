import { useEffect, useState } from "react";
import { request, Unpaired } from "../../api/monitor";
import { steps, type Study } from "./records";
import {
  bounds,
  compatible,
  families,
  ids,
  issue,
  parameters,
  parseSeeds,
  preset,
  same,
  schedule,
  type Family,
  type Version,
  type Workspace,
  type Architecture,
} from "./models";

type Props = { item: Study; denied: (missing: boolean) => void };

export function Model({ item, denied }: Props) {
  const url = "experiments/" + item.id + "/model";
  const [workspace, set] = useState<Workspace>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let live = true;
    void request<Workspace>(url)
      .then((value) => {
        if (live) set(value);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof Unpaired) denied(true);
        else fail(true);
      });
    return () => {
      live = false;
    };
  }, [url, denied]);
  const base = "#experiments/" + item.experiment_id;
  return (
    <>
      <div className="row study-title">
        <a href={base + "/prepare"}>← Prepare</a>
        <a href={base}>Experiment overview</a>
      </div>
      <span className="job-eyebrow">
        {item.name} · Revision {item.revision}
      </span>
      <h1>Configure model</h1>
      {workspace?.history.length && workspace.binding ? (
        <a href={base + "/train"}>Open Train →</a>
      ) : null}
      {workspace ? (
        <Editor
          key={workspace.history[0]?.ordinal ?? 0}
          data={workspace}
          save={async (body) => {
            await request(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            set(await request<Workspace>(url));
          }}
          denied={denied}
        />
      ) : failed ? (
        <p role="alert">
          Unable to verify the saved configuration.{" "}
          <button onClick={() => location.reload()}>Reload</button>
        </p>
      ) : (
        <p role="status">Checking processed data and split…</p>
      )}
    </>
  );
}

function Input({ data }: { data: Workspace }) {
  const b = data.binding;
  if (!b || !compatible(b))
    return (
      <section>
        <span className="job-eyebrow">From Prepare</span>
        <h2>Incompatible input</h2>
        <p role="alert">
          {data.problem ?? "Check the feature order, mask and vocabulary in Prepare."}
        </p>
        <small>Saved versions remain available for inspection.</small>
      </section>
    );
  return (
    <section>
      <span className="job-eyebrow">From Prepare · Verified</span>
      <h2>Corrected v2 · Plan A</h2>
      <div className="counts">
        <div>
          <strong>{b.features.shape.join(" × ")}</strong>
          <small>Input shape</small>
        </div>
        <div>
          <strong>{data.train}</strong>
          <small>Training</small>
        </div>
        <div>
          <strong>{data.validation}</strong>
          <small>Validation</small>
        </div>
      </div>
      <p>
        Single hand · 63 position channels followed by 63 velocities. All frames required. No mask
        or fitted statistics.
      </p>
      <strong>Output order</strong>
      <p>{b.label_order.join(" · ")}</p>
      <small>
        Processed dataset · <code>{b.processed_id.slice(0, 8)}</code>
      </small>
      <details>
        <summary>Input lineage</summary>
        <p>
          Grouped split checked against the authorized development clips. Primary hand by{" "}
          {b.features.primary} track. Gap limit {b.features.max_gap_us / 1000} ms · age limit{" "}
          {b.features.max_age_us / 1000} ms.
        </p>
        <dl>
          {Object.entries({
            "Processed ID": b.processed_id,
            "Managed version": b.dataset_version,
            "Output SHA-256": b.output_sha256,
            Plan: b.features.plan_sha256,
            "Source streams": b.sources,
            Split: b.split,
            "Sample order": b.order,
            "Eligible set": b.eligible_sha256,
            Implementation: b.code,
            Adapter: b.adapter,
          }).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <details>
        <summary>Feature order · {b.features.channels.length} channels</summary>
        <ol className="model-order">
          {b.features.channels.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

const fields: Record<string, string> = {
  width: "Width",
  depth: "Depth",
  heads: "Attention heads",
  ff_width: "Feed-forward width",
  dropout: "Dropout",
  state_size: "State size",
  expansion: "Expansion",
  kernel_size: "Kernel size",
  dt_rank: "Time-step rank",
};
function Graph({ arch, change }: { arch: Architecture; change: (a: Architecture) => void }) {
  const options = Object.entries(arch).filter(([k]) => k !== "id");
  const fixed = !options.length;
  const original = preset(arch.id);
  return (
    <>
      <label>
        Architecture
        <select value={arch.id} onChange={(e) => change(preset(e.target.value as Family))}>
          {ids.map((id) => (
            <option key={id} value={id}>
              {families[id][0]}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <span className="tag">{same(arch, original) ? "Verified preset" : "Custom settings"}</span>
        <code>{arch.id}</code>
      </div>
      <p>{families[arch.id][1]}</p>
      {fixed ? (
        <small>The reference layers are fixed. Edit the run settings below.</small>
      ) : (
        <>
          <div className="model-fields">
            {options.map(([key, value]) => {
              const range = bounds(arch.id, key);
              return (
                <label key={key}>
                  {fields[key]}
                  <input
                    type="number"
                    aria-label={fields[key]}
                    min={range?.minimum}
                    max={range?.maximum}
                    step={key === "dropout" ? "any" : 1}
                    value={Number.isFinite(value) ? Number(value) : ""}
                    onChange={(e) => change({ ...arch, [key]: e.target.valueAsNumber })}
                  />
                  {range && (
                    <small>
                      {range.minimum}{" "}
                      {range.exclusiveMaximum
                        ? "to below " + range.exclusiveMaximum
                        : "to " + range.maximum}
                    </small>
                  )}
                </label>
              );
            })}
          </div>
          <button type="button" disabled={same(arch, original)} onClick={() => change(original)}>
            Reset architecture
          </button>
        </>
      )}
      <details>
        <summary>Historical configurations</summary>
        <p>
          Run 459 used the archive key <code>mamba</code> for Dense + Attention. Genuine Mamba uses{" "}
          <code>mamba-v1</code>. Opening a reference copies only the graph into this draft.
          Checkpoints and historical schedules stay in the archive.
        </p>
        <div className="actions">
          {(["dense-459-v1", "tcn-439-v1", "lstm-417-v1"] as const).map((id) => (
            <button key={id} type="button" onClick={() => change(preset(id))}>
              Open {id.split("-")[1]} as draft
            </button>
          ))}
        </div>
      </details>
    </>
  );
}

function Editor({
  data,
  save,
  denied,
}: {
  data: Workspace;
  save: (body: unknown) => Promise<void>;
  denied: Props["denied"];
}) {
  const latest = data.history[0];
  const [selected, select] = useState<Version | undefined>(latest);
  const [arch, change] = useState(latest?.options.architecture ?? preset("dense-459-v1"));
  const [epochs, limit] = useState(latest?.options.training.epochs ?? schedule.epochs);
  const [seeds, enter] = useState((latest?.options.training.seeds ?? schedule.seeds).join(", "));
  const [busy, lock] = useState(false);
  const [error, fail] = useState(false);
  const training = { ...schedule, epochs, seeds: parseSeeds(seeds) };
  const problem = issue(arch, training);
  const ready = data.binding && compatible(data.binding);
  const stale = selected && selected.processed_id !== data.binding?.processed_id;
  const saved =
    latest &&
    selected === latest &&
    !stale &&
    same(arch, latest.options.architecture) &&
    epochs === latest.options.training.epochs &&
    training.seeds.join() === latest.options.training.seeds.join();
  const disabled = busy || !!problem || !ready || !!stale || !!saved;
  const open = (v?: Version) => {
    select(v);
    change(v?.options.architecture ?? preset("dense-459-v1"));
    limit(v?.options.training.epochs ?? schedule.epochs);
    enter((v?.options.training.seeds ?? schedule.seeds).join(", "));
  };
  const submit = async () => {
    if (disabled) return;
    lock(true);
    fail(false);
    try {
      await save({
        architecture: arch,
        training,
        job: data.job,
        processed_id: data.binding?.processed_id,
        fingerprint: data.fingerprint,
        previous: latest?.ordinal ?? 0,
      });
    } catch (e) {
      if (e instanceof Unpaired) denied(true);
      else fail(true);
    } finally {
      lock(false);
    }
  };
  const state = !ready ? "Blocked" : saved ? "Saved" : "Draft";
  return (
    <>
      <ol className="milestones" aria-label="Experiment stages">
        {steps.map((step, i) => (
          <li key={step} className={i === 3 ? "current" : i < 3 && data.job ? "done" : ""}>
            <span>0{i + 1}</span>
            <strong>{step}</strong>
            <small>
              {[
                data.job ? "Selected" : "Review",
                data.job ? "Registered" : "Review",
                data.job ? "Prepared" : "Review",
                state,
              ][i] ??
                (i === 4
                  ? ready && latest
                    ? "Review"
                    : "Blocked"
                  : i === 5
                    ? "Needs model"
                    : "After report")}
            </small>
          </li>
        ))}
      </ol>
      <div className="study-grid">
        <div>
          <Input data={data} />
          <section>
            <span className="job-eyebrow">Version history</span>
            <h2>Saved configurations · {data.history.length}</h2>
            {!latest ? (
              <p>Your first save pins this input, graph and run settings together.</p>
            ) : (
              data.history.map((v) => (
                <div className="model-entry" key={v.ordinal}>
                  <div>
                    <strong>{families[v.options.architecture.id][0]}</strong>
                    <small>
                      {v.inherited ? "Inherited · " : ""}Seeds {v.options.training.seeds.join(", ")}{" "}
                      · {v.options.training.epochs} epochs
                    </small>
                    <small>
                      <code>{v.id.slice(0, 8)}</code> · Input{" "}
                      <code>{v.processed_id.slice(0, 8)}</code>
                    </small>
                  </div>
                  <button disabled={busy} onClick={() => open(v)}>
                    Open version {v.ordinal}
                  </button>
                </div>
              ))
            )}
            {selected && (
              <details>
                <summary>Version {selected.ordinal} identity</summary>
                <p>
                  Configuration <code>{selected.id}</code>
                </p>
                <p>
                  SHA-256 <code>{selected.sha256}</code>
                </p>
                <p>
                  Prepare job <code>{selected.job}</code>
                </p>
              </details>
            )}
          </section>
        </div>
        <div>
          <section className="configure">
            <div className="row">
              <span className="job-eyebrow">04 · Model</span>
              <span className="tag" role="status">
                {saved
                  ? "Saved version " + latest.ordinal
                  : selected
                    ? "Draft from version " + selected.ordinal
                    : "Unsaved draft"}
              </span>
            </div>
            <fieldset className="model-edit" disabled={busy}>
              <Graph arch={arch} change={change} />
              <div className="counts">
                <div>
                  <strong>
                    {issue(arch, schedule) ? "—" : parameters(arch).toLocaleString("en-US")}
                  </strong>
                  <small>Estimated parameters</small>
                </div>
                <div>
                  <strong>30 × 126</strong>
                  <small>Required input</small>
                </div>
                <div>
                  <strong>5 classes</strong>
                  <small>Full clip only</small>
                </div>
              </div>
              <h2>Run settings</h2>
              <div className="model-fields">
                <label>
                  Epoch limit
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={Number.isFinite(epochs) ? epochs : ""}
                    onChange={(e) => limit(e.target.valueAsNumber)}
                  />
                </label>
                <label>
                  Seeds
                  <input value={seeds} onChange={(e) => enter(e.target.value)} maxLength={100} />
                </label>
              </div>
              <small>
                Each seed defines a separate run. Enter up to eight, separated by commas.
              </small>
              <p>
                Adam · Learning rate 0.0003 · Batch size 32 · One CPU thread. Early stopping after 8
                epochs without higher validation accuracy. These settings are fixed by the worker.
              </p>
            </fieldset>
            {problem && (
              <p role="alert" className="notice">
                {problem}
              </p>
            )}
            {stale && (
              <p role="alert">
                This version belongs to a different input. You can inspect it here.{" "}
                {ready && (
                  <button disabled={busy} onClick={() => open()}>
                    Start fresh with current input
                  </button>
                )}
              </p>
            )}
            {error && (
              <p role="alert">
                Could not confirm this save. Reload to check for changed inputs or newer versions.
              </p>
            )}
            <button className="primary" disabled={disabled} onClick={() => void submit()}>
              {busy ? "Checking input…" : "Save configuration"}
            </button>
          </section>
          <section className="next-step">
            <span className="job-eyebrow">Support</span>
            <h2>Train from a saved version</h2>
            <p>
              Open Train to review saved settings, choose a seed schedule and start a private CPU
              job. Draft edits are excluded.
            </p>
            <small>
              Browser inference is unverified for new configurations. The earlier Dense browser
              export has separate approval. A save creates no weights.
            </small>
          </section>
        </div>
      </div>
    </>
  );
}
