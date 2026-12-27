import { Skeleton } from "../../app/Skeleton";
import { ArchitectureEditor, ArchitectureOverview } from "./ArchitectureEditor";
import { DatasetChanges } from "./DatasetChanges";
import { ConfigurationLineage, ModelConfigurations } from "./ModelConfigurations";
import { TrainingData, InputLineage, TrainingDetails } from "./TrainingPanels";
import { Workflow, StageHeading } from "./Workflow";
import { useEffect, useRef, useState } from "react";
import { request, Unpaired } from "../../api/monitor";
import { type Study } from "./records";
import {
  issue,
  matchesOptions,
  parseSeeds,
  preset,
  rememberConfiguration,
  schedule,
  selectedOrdinal,
  verifiedInput,
  type Options,
  type Version,
  type Workspace,
} from "./models";

type Props = { item: Study; dataset?: string; denied: (missing: boolean) => void };

export function Model({ item, dataset, denied }: Props) {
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
  return (
    <>
      {!workspace && <StageHeading item={item} index={3} next={false} />}
      {workspace ? (
        <Editor
          item={item}
          dataset={dataset}
          key={workspace.history[0]?.ordinal ?? 0}
          data={workspace}
          save={async (body) => {
            const result = await request<{ ordinal: number }>(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const updated = await request<Workspace>(url);
            rememberConfiguration(item.id, result.ordinal);
            set(updated);
          }}
          denied={denied}
        />
      ) : failed ? (
        <p role="alert">
          Unable to verify the saved configuration.{" "}
          <button onClick={() => location.reload()}>Reload</button>
        </p>
      ) : (
        <Skeleton stage="model" label="Checking processed data and split…" />
      )}
    </>
  );
}

function Editor({
  item,
  dataset,
  data,
  save,
  denied,
}: Props & {
  data: Workspace;
  save: (body: unknown) => Promise<void>;
}) {
  const latest = data.history[0];
  const overview = useRef<HTMLElement>(null);
  const [source, select] = useState<Version | undefined>(() => {
    const ordinal = selectedOrdinal(item.id);
    return (
      data.history.find(
        (v) => v.ordinal === ordinal && v.processed_id === data.binding?.processed_id,
      ) ?? latest
    );
  });
  const current = verifiedInput(data);
  const matchingVersion = (options: Options) =>
    data.history.find(
      (v) => v.processed_id === current?.binding.processed_id && matchesOptions(options, v.options),
    );
  // Compare the original input in lineage, but edit the equivalent local version when available.
  const selected =
    source && current && source.processed_id !== current.binding.processed_id
      ? (matchingVersion(source.options) ?? source)
      : source;
  const [editing, setEditing] = useState(false);
  const [arch, change] = useState(selected?.options.architecture ?? preset("dense-459-v1"));
  const [epochs, limit] = useState(selected?.options.training.epochs ?? schedule.epochs);
  const [seeds, enter] = useState((selected?.options.training.seeds ?? schedule.seeds).join(", "));
  const [busy, lock] = useState(false);
  const [error, fail] = useState(false);
  const training = { ...schedule, epochs, seeds: parseSeeds(seeds) };
  const architectureProblem = issue(arch, schedule);
  const problem = issue(arch, training);
  const sourceProblem = selected && issue(selected.options.architecture, selected.options.training);
  const inspecting = !current || !!sourceProblem;
  const options = { architecture: arch, training };
  const edited = !matchesOptions(
    options,
    selected?.options ?? {
      architecture: preset("dense-459-v1"),
      training: schedule,
    },
  );
  // Only a version saved for the current input can be passed to Train.
  const saved =
    inspecting || problem
      ? undefined
      : selected && !edited && selected.processed_id === current.binding.processed_id
        ? selected
        : matchingVersion(options);
  const base = saved ?? selected;
  const compare =
    source &&
    (current ? source.processed_id !== current.binding.processed_id : data.job !== source.job);
  useEffect(() => {
    if (saved) rememberConfiguration(item.id, saved.ordinal);
  }, [item.id, saved]);
  const disabled = busy || !!problem || inspecting || !!saved;
  const open = (v?: Version) => {
    fail(false);
    setEditing(false);
    select(v);
    change(v?.options.architecture ?? preset("dense-459-v1"));
    limit(v?.options.training.epochs ?? schedule.epochs);
    enter((v?.options.training.seeds ?? schedule.seeds).join(", "));
    const panel = overview.current;
    panel?.focus({ preventScroll: true });
    // On stacked layouts the picker can be a full screen below the editor.
    if (panel && panel.getBoundingClientRect().bottom <= 0)
      panel.scrollIntoView({ block: "start" });
  };
  const submit = async () => {
    if (disabled || !current) return;
    lock(true);
    fail(false);
    try {
      await save({
        architecture: arch,
        training,
        job: current.job,
        processed_id: current.binding.processed_id,
        fingerprint: current.fingerprint,
        previous: latest?.ordinal ?? 0,
      });
    } catch (e) {
      if (e instanceof Unpaired) denied(true);
      else fail(true);
    } finally {
      lock(false);
    }
  };
  const editor = { arch, change, editing, busy, inspecting };
  const state = inspecting ? "Blocked" : saved ? "Saved" : "Draft";
  return (
    <>
      <StageHeading
        item={{ ...item, configured: !!latest }}
        index={3}
        next={!!saved && !busy}
        dirty={!inspecting && !saved}
        lineage={
          <>
            {current && <InputLineage binding={current.binding} job={current.job} />}
            {base && <ConfigurationLineage version={base} draft={!saved && !inspecting} />}
            {compare && data.job && (
              <DatasetChanges
                key={source.ordinal}
                revision={item.id}
                version={source}
                currentJob={data.job}
                currentId={current?.binding.processed_id}
                denied={denied}
              />
            )}
          </>
        }
        beforeNext={
          <button
            className={disabled ? "save-model" : "save-model primary"}
            disabled={disabled}
            title="Save the architecture and training settings with this prepared dataset"
            onClick={() => void submit()}
          >
            {busy ? "Saving…" : "Save configuration"}
          </button>
        }
      />
      {error && (
        <p role="alert" className="notice">
          Could not confirm this save. Reload to check for changed inputs or newer versions.
        </p>
      )}
      <Workflow
        item={{ ...item, configured: !!latest }}
        current={3}
        labels={{ 3: state }}
        limit={!saved ? 3 : undefined}
      />
      <div className="study-grid model-grid">
        <div>
          <section className="configure" ref={overview} tabIndex={-1} aria-label="Model settings">
            <ArchitectureOverview
              {...editor}
              problem={architectureProblem}
              toggle={() => setEditing(!editing)}
              input={current && !inspecting ? current.binding : null}
              status={
                inspecting && selected
                  ? "Viewing version " + selected.ordinal
                  : saved
                    ? "Saved version " + saved.ordinal
                    : selected
                      ? "Draft from version " + selected.ordinal
                      : "New draft"
              }
            />
            {sourceProblem && (
              <p role="alert">Cannot load these settings for training. {sourceProblem}</p>
            )}
          </section>
          <ArchitectureEditor {...editor} />
          <section>
            <fieldset
              className="model-edit"
              disabled={busy || inspecting}
              aria-labelledby="training-heading"
            >
              <div className="row">
                <h2 id="training-heading">Training settings</h2>
                {inspecting && <small>Read-only</small>}
              </div>
              <div className="model-fields">
                <div className="model-field">
                  <div className="row">
                    <label htmlFor="model-epochs">Epoch limit</label>
                    <small>1–30</small>
                  </div>
                  <input
                    id="model-epochs"
                    aria-describedby="epoch-help"
                    type="number"
                    min="1"
                    max="30"
                    value={Number.isFinite(epochs) ? epochs : ""}
                    onChange={(e) => limit(e.target.valueAsNumber)}
                  />
                  <small id="epoch-help">Maximum passes through the training data per run.</small>
                </div>
                <div className="model-field">
                  <div className="row">
                    <label htmlFor="model-seeds">Seeds</label>
                    <small>Up to 8</small>
                  </div>
                  <input
                    id="model-seeds"
                    aria-describedby="seed-help"
                    value={seeds}
                    onChange={(e) => enter(e.target.value)}
                    maxLength={100}
                  />
                  <small id="seed-help">
                    One run per seed, each with a different starting point. Separate seeds with
                    commas.
                  </small>
                </div>
              </div>
            </fieldset>
            {problem && !architectureProblem && (
              <p role="alert" className="notice">
                {problem}
              </p>
            )}
            <TrainingDetails training={schedule}>
              Additional training settings <small>Read-only</small>
            </TrainingDetails>
          </section>
        </div>
        <div>
          <TrainingData
            data={data}
            item={item}
            dataset={dataset}
            showProcessedId
            selected={selected}
            current={current}
          />
          <ModelConfigurations
            versions={data.history}
            active={inspecting || !edited ? base : saved}
            ready={!!current}
            edited={edited && !inspecting && !saved}
            fresh={!selected && !edited}
            busy={busy}
            open={open}
          />
        </div>
      </div>
    </>
  );
}
