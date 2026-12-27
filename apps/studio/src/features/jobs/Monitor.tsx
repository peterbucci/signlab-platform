import { Skeleton } from "../../app/Skeleton";
import { WorkspaceHeading } from "../../app/WorkspaceHeading";
import { useEffect, useState, useRef, type FormEvent } from "react";
import {
  follow,
  request,
  state,
  Unpaired,
  type Batch,
  type Summary,
  type Transport,
} from "../../api/monitor";
import { Details } from "./Details";

export function Pairing({ ready }: { ready: () => void }) {
  const [invalid, setInvalid] = useState(false);
  async function pair(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("code");
    const code = typeof value === "string" ? value.trim() : "";
    e.currentTarget.reset();
    try {
      await request("session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      ready();
    } catch {
      setInvalid(true);
    }
  }
  return (
    <section className="job-pair">
      <h2>Connect this browser</h2>
      <p>
        Run <code>python tools/studio.py pair</code> from the project folder. Paste the private
        five-minute code to monitor this workspace for 12 hours.
      </p>
      <form onSubmit={(e) => void pair(e)}>
        <label>
          Pairing code
          <input name="code" type="password" autoComplete="off" required maxLength={80} />
        </label>
        <button className="btn primary">Connect Studio</button>
      </form>
      {invalid && <p role="alert">Could not connect. Check the stack and request a fresh code.</p>}
    </section>
  );
}

export function Selected({
  id,
  denied,
  update,
  compactPreview,
}: {
  id: string;
  denied: (missing: boolean) => void;
  update: (item: Summary) => void;
  compactPreview?: boolean;
}) {
  const [feed, setFeed] = useState<{ batch?: Batch; mode: Transport }>({ mode: "Connecting" });
  const [problem, setProblem] = useState(false);
  useEffect(
    () =>
      follow(
        id,
        (batch, mode) => {
          setFeed({ batch, mode });
          if (batch) update(batch.job);
        },
        denied,
      ),
    [id, denied, update],
  );
  async function cancel() {
    try {
      await request("jobs/" + id + "/cancel", { method: "POST", body: "{}" });
      setProblem(false);
    } catch {
      setProblem(true);
    }
  }
  return (
    <>
      {problem && (
        <p role="alert">
          Cancellation could not be confirmed. Check the job status before retrying.
        </p>
      )}
      {feed.batch ? (
        <Details
          batch={feed.batch}
          transport={feed.mode}
          cancel={() => void cancel()}
          compactPreview={compactPreview}
        />
      ) : feed.mode === "Disconnected" ? (
        <section role="status">Connection lost. Retrying…</section>
      ) : compactPreview ? (
        <section role="status">Preparing preview…</section>
      ) : (
        <Skeleton label="Loading recorded events…" />
      )}
    </>
  );
}

export default function Monitor({
  hash,
  paired,
  denied: clearIndex,
}: {
  hash: string;
  paired: () => void;
  denied: () => void;
}) {
  const id = hash.match(/^#jobs\/([0-9a-f-]{36})$/)?.[1];
  const [items, setItems] = useState<Summary[]>([]);
  const [access, setAccess] = useState<"checking" | "pair" | "ready" | "offline">("checking");
  useEffect(() => {
    if (access === "pair") clearIndex();
  }, [access, clearIndex]);
  const [missing, setMissing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const key = useRef("");
  const [denied] = useState(() => (missing: boolean) => {
    if (missing) setMissing(location.hash);
    else setAccess("pair");
  });
  const [update] = useState(
    () => (job: Summary) =>
      setItems((old) =>
        old.some((j) => j.job_id === job.job_id)
          ? old.map((j) => (j.job_id === job.job_id ? job : j))
          : [job, ...old].slice(0, 12),
      ),
  );

  useEffect(() => {
    if (
      window.signlabDesktop ||
      access !== "ready" ||
      !("serviceWorker" in navigator) ||
      !import.meta.env.PROD
    )
      return;
    void navigator.serviceWorker
      .register("/monitor-sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        const paths = performance
          .getEntriesByType("resource")
          .map((r) => new URL(r.name))
          .filter((url) => url.origin === location.origin)
          .map((url) => url.pathname);
        registration.active?.postMessage(paths);
      })
      .catch(() => {
        /* Offline shell caching is optional. */
      });
  }, [access]);

  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const data = await request<{ items: Summary[] }>("jobs");
        if (!active) return;
        setItems((old) =>
          data.items.map((job) => {
            const seen = old.find((item) => item.job_id === job.job_id);
            return seen && seen.event_seq > job.event_seq ? seen : job;
          }),
        );
        setAccess("ready");
        timer = window.setTimeout(() => void refresh(), 10000);
      } catch (e) {
        if (!active) return;
        if (e instanceof Unpaired) {
          setAccess("pair");
          return;
        }
        setAccess((old) => (old === "ready" ? old : "offline"));
        timer = window.setTimeout(() => void refresh(), 3000);
      }
    }
    if (access !== "pair") void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [access]);
  useEffect(() => {
    if (access !== "ready") return;
    if (id) localStorage.setItem("signlab.last-job", id);
    else {
      const previous = localStorage.getItem("signlab.last-job");
      const next = previous && /^[0-9a-f-]{36}$/.test(previous) ? previous : items[0]?.job_id;
      if (next) location.replace("#jobs/" + next);
    }
  }, [access, id, items]);

  async function start() {
    if (busy) return;
    setBusy(true);
    key.current ||= crypto.randomUUID();
    try {
      const job = await request<Summary>("check", {
        method: "POST",
        headers: { "Idempotency-Key": key.current },
        body: "{}",
      });
      key.current = "";
      setError(false);
      setMissing(undefined);
      location.hash = "#jobs/" + job.job_id;
    } catch (e) {
      if (e instanceof Unpaired) setAccess("pair");
      else setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="jobs">
      <WorkspaceHeading route="#jobs">
        {access === "ready" && (
          <button className="btn primary" disabled={busy} onClick={() => void start()}>
            {busy ? "Submitting…" : error ? "Check submission" : "Run synthetic check"}
          </button>
        )}
      </WorkspaceHeading>
      <p>
        Follow extraction, preparation, training and registration jobs across attempts. Synthetic
        checks compute differences. No model is trained.
      </p>
      {error && <p role="alert">Submission unconfirmed. Check again with the same request key.</p>}
      {access === "offline" && (
        <section role="status">
          <h2>Waiting for the private stack</h2>
          <p>
            Start <code>python tools/studio.py</code> and open Studio on port 5180. Reconnecting
            automatically.
          </p>
        </section>
      )}
      {access === "checking" && <Skeleton layout="jobs" label="Connecting to Studio…" />}
      {access === "pair" && (
        <Pairing
          ready={() => {
            paired();
            setAccess("checking");
          }}
        />
      )}
      {access === "ready" && (
        <div className="job-layout">
          <section className="job-recent">
            <h2>Recent jobs</h2>
            {items.length === 0 && <p>No jobs recorded.</p>}
            <nav aria-label="Recent jobs">
              {items.map((item) => (
                <a
                  href={"#jobs/" + item.job_id}
                  key={item.job_id}
                  onClick={() => setMissing(undefined)}
                  aria-current={id === item.job_id ? "page" : undefined}
                >
                  <strong>
                    {item.stage} · {new Date(item.created_at).toLocaleDateString()}
                  </strong>
                  <small>
                    {state(item)} · {new Date(item.created_at).toLocaleTimeString("en-GB")}
                  </small>
                </a>
              ))}
            </nav>
          </section>
          {missing === hash ? (
            <section role="alert">This job is unavailable. Select another recent job.</section>
          ) : id ? (
            <Selected key={id} id={id} denied={denied} update={update} />
          ) : (
            <section>
              <h2>Watch a synthetic check</h2>
              <p>
                Start a paced check to see 60 real differences computed, then verify the receipt.
              </p>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
