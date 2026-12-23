import { Dashboard, Create } from "./Dashboard";
import { Resources } from "./Resources";
import { Workflow, StageHeading, Lineage } from "./Workflow";
import { useState, useEffect, useCallback, useRef } from "react";
import { Pairing, Selected } from "../jobs/Monitor";
import { request, Unpaired, terminal, state, type Summary } from "../../api/monitor";
import { Evaluate } from "./Evaluate";
import { Train } from "./Train";
import { Model } from "./Model";
import { Prepare } from "./Prepare";
import { Catalog, Coverage, Output } from "./Catalog";
import { format, steps, stages, compatible, type Study, type Kind, type Source } from "./records";
import "./research.css";

const write = <T,>(path: string, body: unknown, key = crypto.randomUUID()) =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
type Payload = { sources: Source[]; experiments: Study[] };
const valid = (name: string) => /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,55}$/.test(name);
type Act = (fn: () => Promise<void>) => void;

function Guide({
  item,
  sources,
  busy,
  act,
  refresh,
  denied,
}: {
  item: Study;
  sources: Source[];
  busy: boolean;
  act: Act;
  refresh: () => Promise<void>;
  denied: (missing: boolean) => void;
}) {
  const [name, rename] = useState(item.name);
  const [version, choose] = useState(item.version_id ?? "");
  const [streams, configure] = useState<Kind[]>(item.streams);
  const key = useRef<ReturnType<typeof crypto.randomUUID> | null>(null);
  const source = sources.find((s) => s.id === version);
  const dirty =
    version !== (item.version_id ?? "") ||
    name !== item.name ||
    streams.join() != item.streams.join();
  const result = source?.batches.find((b) => b.job === (item.reuse_job ?? item.job?.id));
  const active =
    item.preparing === "queued" ||
    item.preparing === "running" ||
    item.job?.status === "running" ||
    item.job?.status === "queued";
  const ready = !!source && !!streams.length;
  const reuse = compatible(source, streams);
  const [watch, setWatch] = useState(item.job?.id);
  const [live, setLive] = useState<Summary>();
  const update = useCallback(
    (job: Summary) => {
      setLive(job);
      if (terminal(job) && job.status !== item.job?.status) void refresh();
    },
    [refresh, item.job?.status],
  );
  const failed = item.job?.status === "failed" || item.job?.status === "cancelled";
  const failures = item.job?.failed ?? [];
  const retryCount = failures.length * streams.length;
  const [duplicateId] = useState(() => crypto.randomUUID());
  const save = (duplicate = false, reuse_job: string | null = null) =>
    act(async () => {
      const id = duplicate ? duplicateId : item.experiment_id;
      await write("experiments", {
        name: duplicate && name === item.name ? name.slice(0, 50) + " copy" : name,
        experiment_id: id,
        previous: duplicate ? null : item.id,
        copied_from: duplicate ? item.id : null,
        version_id: version || null,
        streams,
        reuse_job: reuse_job ?? (result && reuse.includes(result) ? result.job : null),
      });
      if (duplicate) location.hash = "#experiments/" + id;
      else await refresh();
    });
  const start = () =>
    act(async () => {
      key.current ??= crypto.randomUUID();
      const job = await write<Summary>("experiments/" + item.id + "/extract", {}, key.current);
      key.current = null;
      setWatch(job.job_id);
      await refresh();
    });
  const set = (k: Kind) =>
    configure(
      (["hands", "pose"] as const).filter((v) =>
        v === k ? !streams.includes(k) : streams.includes(v),
      ),
    );
  const status = [
    version !== (item.version_id ?? "") ? "Unsaved" : item.version_id ? "Selected" : "Choose",
    dirty
      ? "Unsaved"
      : result
        ? "Registered"
        : item.reuse_job
          ? "Reused"
          : live && live.job_id === watch
            ? state(live)
            : (item.job?.status ?? (item.version_id ? "Configure" : "Blocked")),
    !result || dirty ? "Blocked" : (item.preparing ?? (source?.train ? "Ready" : "Restricted")),
    dirty
      ? "Blocked"
      : item.configured
        ? "Saved"
        : item.preparing === "registered"
          ? "Review"
          : "Blocked",
    dirty ? "Blocked" : item.trained ? "Trained" : item.configured ? "Review" : "Blocked",
    dirty ? "Blocked" : (item.scoring ?? (item.trained ? "Review" : "Blocked")),
    dirty ? "Blocked" : item.evaluated ? "Private" : "After report",
  ];
  return (
    <>
      <StageHeading item={item} index={location.hash.endsWith("/extract") ? 1 : 0}>
        {" "}
        <div className="actions">
          <button className="btn" disabled={busy || !valid(name)} onClick={() => save(true)}>
            Duplicate
          </button>
          <button
            className="btn primary"
            disabled={busy || !dirty || !valid(name) || active}
            onClick={() => save()}
          >
            Save revision
          </button>
        </div>
      </StageHeading>
      <Workflow
        item={item}
        current={location.hash.endsWith("/extract") ? 1 : 0}
        labels={status}
        limit={dirty ? 0 : undefined}
      />
      <div className={location.hash.endsWith("/extract") ? "study-grid is-extract" : "study-grid"}>
        <div>
          <section className="configure">
            <div className="between">
              <h2>{item.name}</h2>
              <span className={"pill " + (dirty ? "warn" : "good")}>
                Revision {item.revision} · {dirty ? "Unsaved changes" : "Saved"}
              </span>
            </div>
            <label>
              Experiment name
              <input value={name} maxLength={56} onChange={(e) => rename(e.target.value)} />
            </label>
            <label>
              Dataset version
              <select
                aria-label="Dataset version"
                value={version}
                disabled={active}
                onChange={(e) => {
                  choose(e.target.value);
                  configure([]);
                }}
              >
                <option value="">Choose a registered version</option>
                {sources
                  .filter((s) => s.id)
                  .map((s) => (
                    <option key={s.id} value={s.id ?? ""}>
                      {s.dataset} · {s.id?.slice(0, 8)}
                    </option>
                  ))}
              </select>
            </label>
            <a href="#datasets">Review and register datasets →</a>
            {source && (
              <div className="source-summary">
                <Coverage source={source} />
              </div>
            )}
          </section>
          <section>
            <h2>Landmark streams</h2>
            <p>
              {!source
                ? "Select an authorized version first."
                : source.route === "video"
                  ? "Synchronized MediaPipe tasks · CPU · No facial analysis"
                  : "Verified single-hand coordinates. Pose needs an approved video source."}
            </p>
            <div className="stream-choices">
              {(["hands", "pose"] as const).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={streams.includes(k)}
                    disabled={active || !source || (k === "pose" && source.route === "raw")}
                    onChange={() => set(k)}
                  />
                  {format([k])}
                </label>
              ))}
            </div>
            {ready && (
              <small>
                {source.eligible} clips · {streams.length * source.eligible} requested streams
              </small>
            )}
          </section>
        </div>
        <div>
          <section className="next-step">
            <span className="job-eyebrow">Next action</span>
            {!valid(name) ? (
              <h2>Use a short name with letters, numbers, spaces, underscores or hyphens.</h2>
            ) : dirty ? (
              <>
                <h2>Save your configuration</h2>
                <p>
                  Changing inputs creates a new revision. Previous results stay linked to the saved
                  revision.
                </p>
                <button className="primary" disabled={busy || active} onClick={() => save()}>
                  Save changes
                </button>
              </>
            ) : !source ? (
              <>
                <h2>Choose a dataset version</h2>
                <p>Review the source and its permissions before extracting landmarks.</p>
              </>
            ) : !ready ? (
              <h2>Choose at least one stream</h2>
            ) : result ? (
              <>
                <h2>Streams registered</h2>
                {item.preparing === "registered" && (
                  <p>
                    <a href={"#experiments/" + item.experiment_id + "/model"}>Open Model →</a>
                    {" · "}
                    <a href={"#experiments/" + item.experiment_id + "/train"}>Open Train →</a>
                    {" · "}
                    <a href={"#experiments/" + item.experiment_id + "/evaluate"}>Open Evaluate →</a>
                  </p>
                )}
                <a href={"#experiments/" + item.experiment_id + "/prepare"}>
                  {source.train ? "Open Prepare →" : "Review Prepare requirements →"}
                </a>
                <p>
                  {source.train
                    ? "Review a sample and prepare features from these streams."
                    : "Preparation requires separate development permission and a reviewed split."}
                </p>
              </>
            ) : active ? (
              <h2>Follow the current job</h2>
            ) : (
              <>
                <h2>
                  {failed
                    ? "Resume from verified clips"
                    : source.route === "raw"
                      ? "Verify and register raw hands"
                      : "Extract synchronized landmarks"}
                </h2>
                {failed && (
                  <p>
                    {retryCount > 0 ? (
                      <>
                        {failures.length === 1 ? "Clip " : "Clips "}
                        {failures.map((n) => n + 1).join(", ")} failed. Check source hashes and task
                        files.{" "}
                        {retryCount === 1
                          ? "One stream needs a retry."
                          : "Up to " + retryCount + " streams may need a retry."}{" "}
                      </>
                    ) : item.job?.status === "cancelled" ? (
                      "You cancelled this job. "
                    ) : (
                      "Check the worker and approved inputs. "
                    )}
                    Retrying verifies cached streams and computes only missing ones.
                  </p>
                )}
                {reuse.map((b) => (
                  <button key={b.job} disabled={busy} onClick={() => save(false, b.job)}>
                    Reuse verified streams · {b.job.slice(0, 8)}
                  </button>
                ))}
                <button className="primary" disabled={busy} onClick={start}>
                  {failed
                    ? "Retry extraction"
                    : source.route === "raw"
                      ? "Register landmarks"
                      : "Start extraction"}
                </button>
              </>
            )}
            {watch && (
              <p>
                <a href={"#jobs/" + watch}>Open Jobs &amp; lineage →</a>
              </p>
            )}
          </section>
          {watch && <Selected key={watch} id={watch} update={update} denied={denied} />}
          {result && !dirty && <Output batch={result} kinds={streams} />}
          <Lineage item={item} />
          <section>
            <h2>Stage requirements</h2>
            {steps.slice(3).map((s, i) => (
              <div className="remaining" key={s}>
                <b>{s}</b>
                <small>{stages[i + 3]}</small>
              </div>
            ))}
          </section>
          <details className="identity">
            <summary>Saved configuration</summary>
            <p>
              Revision <code>{item.id}</code>
            </p>
            <p>
              Dataset version <code>{item.version_id ?? "None"}</code>
            </p>
            <p>{format(item.streams) || "No streams selected"}</p>
            {item.copied_from && (
              <p>
                Copied from <code>{item.copied_from}</code>
              </p>
            )}
          </details>
        </div>
      </div>
    </>
  );
}

const sections = {
  "#datasets": {
    title: "Datasets",
    description: "Register a raw version once. Reuse its verified streams across experiments.",
  },
  "#library": {
    title: "Model registry",
    description:
      "Private checkpoints from the latest saved experiment revisions. Browser inference requires separate qualification.",
  },
  "#compare": {
    title: "Compare experiments",
    description:
      "Choose two or three saved independent reports from current revisions. The first selection is the reference.",
  },
};

export default function Research({
  hash,
  updateIndex,
}: {
  hash: string;
  updateIndex: (items?: Study[], problem?: string) => void;
}) {
  const [route, id, stage] = hash.split("/");
  const section =
    route === "#datasets" || route === "#library" || route === "#compare"
      ? sections[route]
      : undefined;
  const home = route === "#experiments" && (!id || id === "new");
  const needsSources = route === "#datasets" || (route === "#experiments" && stage !== "register");
  const [data, setData] = useState<Payload>();
  const [pair, setPair] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestNo = useRef(0);
  const deny = useCallback(
    (missing: boolean) =>
      missing ? setError("Job unavailable. Refresh the workspace.") : setPair(true),
    [],
  );
  const load = useCallback(async () => {
    const seq = ++requestNo.current;
    try {
      const [sources, experiments] = await Promise.all([
        needsSources ? request<Source[]>("datasets") : Promise.resolve([]),
        request<Study[]>("experiments"),
      ]);
      if (seq === requestNo.current) {
        setData({ sources, experiments });
        setError("");
        setPair(false);
      }
    } catch (e) {
      if (seq !== requestNo.current) return;
      if (e instanceof Unpaired) setPair(true);
      else setError("Workspace unavailable. Check the private stack.");
    }
  }, [needsSources]);
  useEffect(() => {
    if (pair) updateIndex(undefined, "Connect");
    else if (data) updateIndex(data.experiments);
    else if (error) updateIndex(undefined, "Offline");
  }, [updateIndex, data, pair, error]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, hash]);
  // A refresh can race an API restart before the stage monitor mounts.
  // Retry only the initial GETs, never an action or a pairing exchange.
  useEffect(() => {
    if (data || pair || !error) return;
    let stopped = false;
    let timer: number;
    const retry = async () => {
      await load();
      if (!stopped) timer = window.setTimeout(() => void retry(), 2500);
    };
    timer = window.setTimeout(() => void retry(), 2500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [data, pair, error, load]);
  const action = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (e instanceof Unpaired) setPair(true);
      else
        setError(
          "Could not confirm this action. Check the saved revision, compatible streams and private storage. Refresh to reconcile.",
        );
    } finally {
      setBusy(false);
    }
  };
  const act: Act = (fn) => void action(fn);
  const [creating, open] = useState<Source | true | false>(id === "new");
  const item = data?.experiments.find((s) => s.experiment_id === id);
  const current =
    item ??
    data?.experiments.find(
      (s) => s.experiment_id === sessionStorage.getItem("signlab.lastExperiment"),
    ) ??
    data?.experiments[0];
  useEffect(() => {
    if (item) sessionStorage.setItem("signlab.lastExperiment", item.experiment_id);
  }, [item]);
  const create = data && !pair ? () => open(true) : undefined;
  const desktop = window.signlabDesktop;
  const sample = desktop
    ? () =>
        act(async () => {
          const pending = "studio.pendingSample";
          const experiment_id = localStorage.getItem(pending) ?? crypto.randomUUID();
          localStorage.setItem(pending, experiment_id);
          const result = await desktop.sample();
          if (result.error) {
            setError(result.error);
            return;
          }
          const find = async () => {
            const rows = (await request<Source[]>("datasets")).filter(
              (s) =>
                s.dataset === "Five signs development" &&
                s.origin === "synthetic" &&
                s.route === "raw" &&
                s.train === 16 &&
                s.validation === 5 &&
                s.eligible === 21 &&
                s.grouped === 21 &&
                s.use === "extraction",
            );
            if (rows.length !== 1) throw Error("Unverified fixture");
            return rows[0]!;
          };
          let source = await find();
          if (!source.id) {
            await write("datasets", { digest: source.digest });
            source = await find();
          }
          if (!source.id) throw Error("Registration not confirmed");
          const previous = (await request<Study[]>("experiments")).find(
            (s) => s.experiment_id === experiment_id,
          );
          if (!previous) {
            await write("experiments", {
              name: "Generated sample " + experiment_id.slice(0, 8),
              experiment_id,
              version_id: source.id,
              streams: ["hands"],
            });
          } else if (previous.version_id !== source.id) throw Error("Sample conflict");
          localStorage.removeItem(pending);
          location.hash = "#experiments/" + experiment_id + "/extract";
        })
    : undefined;
  const standalone = home || route === "#compare" || route === "#library" || stage === "register";
  const pending = pair ? (
    <Pairing ready={() => void load()} />
  ) : (
    <div className="stack">
      <h2>{error ? "Connection interrupted" : "Opening workspace"}</h2>
      <p role="status">
        {error
          ? "Reconnecting to the private stack. Saved jobs continue on the worker."
          : section
            ? "Loading " + section.title.toLowerCase() + "…"
            : "Loading experiment details…"}
      </p>
      {error && (
        <button className="btn" onClick={() => void load()}>
          Refresh workspace
        </button>
      )}
    </div>
  );
  return (
    <main className={standalone ? "" : "jobs research"}>
      {section && (
        <div className="heading between">
          <div>
            <div className="eyebrow">
              {route === "#compare" ? "Workspace" : "Workspace resources"}
            </div>
            <h1>{section.title}</h1>
            <p className="lead">{section.description}</p>
          </div>
          {route === "#datasets" && (
            <a className="btn" href="#experiments">
              Back to experiments →
            </a>
          )}
        </div>
      )}
      {data && !pair && creating && (
        <Create
          valid={valid}
          source={creating === true ? undefined : creating}
          busy={busy}
          error={error}
          close={() => {
            open(false);
            if (id === "new") location.hash = "#experiments";
          }}
          submit={(name, experiment_id) =>
            act(async () => {
              await write("experiments", {
                name,
                experiment_id,
                version_id: creating === true ? null : creating.id,
                streams: creating === true ? [] : ["hands"],
              });
              location.hash = "#experiments/" + experiment_id;
            })
          }
        />
      )}
      {error && data && (
        <div role="alert" className="notice">
          {error}
          <button onClick={() => void load()}>Refresh workspace</button>
        </div>
      )}
      {pair || !data ? (
        home ? (
          <Dashboard sources={[]} items={[]}>
            {pending}
          </Dashboard>
        ) : (
          pending
        )
      ) : route === "#datasets" ? (
        <Catalog
          start={open}
          sources={data.sources}
          busy={busy}
          register={(s) =>
            act(async () => {
              await write("datasets", { digest: s.digest });
              await load();
            })
          }
        />
      ) : home ? (
        <Dashboard
          items={data.experiments}
          current={current}
          sources={data.sources}
          create={create}
          sample={sample}
          busy={busy}
        />
      ) : route === "#library" || route === "#compare" || (item && stage === "register") ? (
        <Resources route={route ?? ""} item={item} items={data.experiments} denied={deny} />
      ) : item && hash.split("/")[2] === "evaluate" ? (
        <Evaluate key={hash} item={item} selected={hash.split("/")[3]} denied={deny} />
      ) : item && hash.endsWith("/train") ? (
        <Train key={item.id} item={item} denied={deny} />
      ) : item && hash.endsWith("/model") ? (
        <Model key={item.id} item={item} denied={deny} />
      ) : item && hash.endsWith("/prepare") ? (
        <Prepare
          key={item.id}
          item={item}
          source={data.sources.find((s) => s.id !== null && s.id === item.version_id)}
          denied={deny}
        />
      ) : item ? (
        <Guide
          key={item.id}
          item={item}
          busy={busy}
          act={act}
          sources={data.sources}
          refresh={load}
          denied={deny}
        />
      ) : (
        <p>
          Experiment unavailable. <a href="#experiments">View experiments</a>
        </p>
      )}
    </main>
  );
}
