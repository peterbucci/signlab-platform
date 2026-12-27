import { RouteSkeleton, Skeleton } from "../../app/Skeleton";
import { WorkspaceHeading } from "../../app/WorkspaceHeading";
import { Dashboard, Create } from "./Dashboard";
import { Resources } from "./Resources";
import { ExperimentActionProvider } from "./ExperimentActions";
import { RevisionHistory } from "./RevisionHistory";
import { Workflow, StageHeading } from "./Workflow";
import { DatasetSelection } from "./DatasetSelection";
import { useState, useEffect, useCallback, useRef } from "react";
import { Pairing, Selected } from "../jobs/Monitor";
import { request, Unpaired, UnknownJob, terminal, state, type Summary } from "../../api/monitor";
import { preparationBlock, routeFor } from "./progress";
import { Evaluate } from "./Evaluate";
import { Train } from "./Train";
import { Model } from "./Model";
import { Prepare } from "./Prepare";
import { Catalog, Output } from "./Catalog";
import { format, compatible, type Study, type Kind, type Source } from "./records";

import "./research.css";

const write = <T,>(path: string, body: unknown, key = crypto.randomUUID()) =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
type Payload = { sources: Source[]; experiments: Study[]; revisions?: Study[] | null };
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
  const [version, choose] = useState(item.version_id ?? "");
  const [streams, configure] = useState<Kind[]>(item.streams);
  const key = useRef<ReturnType<typeof crypto.randomUUID> | null>(null);
  const source = sources.find((s) => s.id === version);
  const dirty = version !== (item.version_id ?? "") || streams.join() != item.streams.join();
  const startsDraft = dirty && item.draft === false;
  const draftDescription = startsDraft
    ? "Saves a new draft. Previous results remain in revision history."
    : undefined;
  const result = source?.batches.find((b) => b.job === (item.reuse_job ?? item.job?.id));
  const active =
    item.scoring === "queued" ||
    item.scoring === "running" ||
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
  const save = (reuse_job: string | null = null, next = false) =>
    act(async () => {
      await write("experiments", {
        name: item.name,
        experiment_id: item.experiment_id,
        previous: item.id,
        version_id: version || null,
        streams,
        reuse_job,
      });
      await refresh();
      if (next) location.hash = routeFor(item, 1);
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
  const extract = location.hash.endsWith("/extract");
  return (
    <>
      <StageHeading
        item={item}
        index={extract ? 1 : 0}
        dirty={dirty}
        next={extract ? !!result && ready : !!source}
        nextLabel={
          extract && result && item.preparationBlock ? "Review Prepare requirements →" : undefined
        }
      >
        {dirty ? (
          <button
            className="primary"
            title={draftDescription}
            aria-description={draftDescription}
            disabled={busy || active || item.draft === undefined}
            onClick={() => save(null, !extract && !!version)}
          >
            {startsDraft
              ? extract || !version
                ? "Save as draft"
                : "Save draft & continue"
              : extract || !version
                ? "Save changes"
                : "Save and continue"}
          </button>
        ) : null}
      </StageHeading>
      <Workflow
        item={item}
        current={extract ? 1 : 0}
        labels={
          dirty
            ? { [extract ? 1 : 0]: "Unsaved" }
            : live && live.job_id === watch && !terminal(live)
              ? { 1: state(live) }
              : undefined
        }
        limit={dirty ? (extract ? 1 : 0) : undefined}
      />
      {item.draft === undefined && (
        <p className="notice" role="status">
          Update the private stack to enable draft editing.
        </p>
      )}
      {!extract ? (
        <DatasetSelection
          sources={sources}
          source={source}
          value={version}
          disabled={active || item.draft === undefined}
          onChange={(next) => {
            choose(next);
            configure(next ? ["hands"] : []);
          }}
        />
      ) : (
        <div className="study-grid intake">
          <section className="configure">
            <h2>Landmark streams</h2>
            <p>{source?.dataset}</p>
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
                    disabled={
                      active ||
                      item.draft === undefined ||
                      !source ||
                      (k === "pose" && source.route === "raw")
                    }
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
          <section className="next-step">
            {dirty ? (
              <h2>Save your configuration</h2>
            ) : !source || !ready ? (
              <h2>Choose a dataset and at least one stream</h2>
            ) : result ? (
              <>
                <h2>Streams registered</h2>
                {item.preparationBlock && <p>{item.preparationBlock}</p>}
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
                  <button
                    key={b.job}
                    disabled={busy || item.draft === undefined}
                    onClick={() => save(b.job)}
                  >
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
          </section>
        </div>
      )}
      {extract && result && !dirty && <Output batch={result} kinds={streams} />}
      {extract && watch && !result && (
        <Selected key={watch} id={watch} update={update} denied={denied} />
      )}
    </>
  );
}

export default function Research({
  hash,
  updateIndex,
}: {
  hash: string;
  updateIndex: (items?: Study[]) => void;
}) {
  const [route = "", id, stage] = hash.split("/");
  const home = route === "#experiments" && (!id || id === "new");
  const needsHistory = route === "#library" || route === "#compare" || stage === "history";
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
      const [sources, experiments, revisions] = await Promise.all([
        needsSources ? request<Source[]>("datasets") : Promise.resolve([]),
        request<Study[]>("experiments"),
        needsHistory
          ? request<Study[]>("experiment-revisions").catch((error: unknown) => {
              if (error instanceof UnknownJob) return null;
              throw error;
            })
          : Promise.resolve(undefined),
      ]);
      if (seq === requestNo.current) {
        setData({
          sources,
          revisions,
          experiments: needsSources
            ? experiments.map((item) => ({
                ...item,
                preparationBlock: preparationBlock(item, sources),
              }))
            : experiments,
        });
        setError("");
        setPair(false);
      }
    } catch (e) {
      if (seq !== requestNo.current) return;
      if (e instanceof Unpaired) setPair(true);
      else setError("Workspace unavailable. Check the private stack.");
    }
  }, [needsSources, needsHistory]);
  useEffect(() => {
    if (pair) updateIndex(undefined);
    else if (data) updateIndex(data.experiments);
    else if (error) updateIndex(undefined);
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
  const standalone =
    home ||
    route === "#compare" ||
    route === "#library" ||
    stage === "register" ||
    stage === "history";
  if (!pair && !data && !error) return <RouteSkeleton path={hash} />;
  const pending = pair ? (
    <Pairing ready={() => void load()} />
  ) : (
    <div className="stack">
      <h2>Connection interrupted</h2>
      <p role="status">Reconnecting to the private stack. Saved jobs continue on the worker.</p>
      <button className="btn" onClick={() => void load()}>
        Refresh workspace
      </button>
    </div>
  );
  const source = item?.version_id ? data?.sources.find((s) => s.id === item.version_id) : undefined;
  const content = (
    <main className={standalone ? "" : "jobs research"}>
      <WorkspaceHeading route={route} />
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
          busy={busy}
        />
      ) : item && stage === "history" ? (
        data.revisions === undefined ? (
          <Skeleton layout="list" label="Loading revision history…" />
        ) : data.revisions === null ? (
          <p>Update the private stack to view revision history.</p>
        ) : (
          <RevisionHistory item={item} revisions={data.revisions} sources={data.sources} />
        )
      ) : route === "#library" || route === "#compare" || (item && stage === "register") ? (
        <Resources
          route={route ?? ""}
          item={item}
          items={data.revisions ?? data.experiments}
          current={data.experiments}
          denied={deny}
        />
      ) : item && hash.split("/")[2] === "evaluate" ? (
        <Evaluate key={hash} item={item} selected={hash.split("/")[3]} denied={deny} />
      ) : item && hash.endsWith("/train") ? (
        <Train key={item.id} item={item} denied={deny} />
      ) : item && hash.endsWith("/model") ? (
        <Model key={item.id} item={item} dataset={source?.dataset} denied={deny} />
      ) : item && hash.endsWith("/prepare") ? (
        <Prepare key={item.id} item={item} source={source} denied={deny} />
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
  if (!item || route !== "#experiments") return content;
  const rename = (name: string, close: () => void) =>
    act(async () => {
      await write("experiments/" + item.experiment_id + "/rename", {
        name,
        previous_name: item.name,
      });
      await load();
      close();
    });
  const duplicate = (name: string, id: string, close: () => void) =>
    act(async () => {
      // Register normally loads only reports. Resolve the saved batch on demand for a copy.
      const sources = needsSources ? data?.sources : await request<Source[]>("datasets");
      const source = sources?.find((s) => s.id === item.version_id);
      const batch = compatible(source, item.streams).find(
        (b) => b.job === (item.reuse_job ?? item.job?.id),
      );
      await write("experiments", {
        name,
        experiment_id: id,
        copied_from: item.draft ? null : item.id,
        version_id: item.version_id,
        streams: item.streams,
        reuse_job: batch?.job ?? null,
      });
      close();
      location.hash = "#experiments/" + id;
    });
  return (
    <ExperimentActionProvider operations={{ rename, duplicate, valid, busy, error }}>
      {content}
    </ExperimentActionProvider>
  );
}
