import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { Workspace } from "../features/plans/Workspace";
import { LoadBoundary } from "./LoadBoundary";

const Research = lazy(() => import("../features/research/Research"));
const Monitor = lazy(() => import("../features/jobs/Monitor"));

const studies = [
  {
    route: "#results",
    label: "Model architectures",
    View: lazy(() => import("../features/comparison/Results")),
  },
  {
    route: "#landmarks",
    label: "Landmark study",
    View: lazy(() => import("../features/comparison/LandmarkResults")),
  },
  {
    route: "#grid",
    label: "Models × inputs",
    View: lazy(() => import("../features/comparison/GridResults")),
  },
];

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const route = hash.split("?")[0];
  const study = studies.find((s) => s.route === route);
  const research =
    route === "#datasets" ||
    route === "#experiments" ||
    route?.startsWith("#experiments/") === true;
  const results = !!study;
  const jobs = route === "#jobs" || route?.startsWith("#jobs/") === true;
  useEffect(() => {
    document.title =
      (research
        ? "Research workspace"
        : jobs
          ? "Jobs & lineage"
          : results
            ? "Results"
            : "Feature plans") + " · SignLab Studio";
  }, [results, jobs, research]);

  return (
    <>
      <header>
        <div>
          <b>SignLab</b> Studio
        </div>
        <nav aria-label="Studio">
          <a
            href="#experiments"
            aria-current={research && route !== "#datasets" ? "page" : undefined}
          >
            Experiments
          </a>
          <a href="#datasets" aria-current={route === "#datasets" ? "page" : undefined}>
            Datasets
          </a>
          <a href="#plans" aria-current={!results && !jobs && !research ? "page" : undefined}>
            Feature plans
          </a>
          <a href={jobs ? hash : "#jobs"} aria-current={jobs ? "page" : undefined}>
            Jobs &amp; lineage
          </a>
          <a href={results ? hash : "#results"} aria-current={results ? "page" : undefined}>
            Results
          </a>
        </nav>
        <a
          href="http://127.0.0.1:4176/"
          target="_blank"
          rel="noreferrer"
          title="Start the local recognition tools separately"
        >
          Local recognition ↗
        </a>
      </header>
      {/* Keep drafts, preview files and in-progress edits intact across navigation. */}
      <Workspace hidden={results || jobs || research} />
      {research && (
        <LoadBoundary key="research">
          <Suspense fallback={<p role="status">Loading workspace…</p>}>
            <Research key={hash} hash={hash} />
          </Suspense>
        </LoadBoundary>
      )}
      {jobs && (
        <LoadBoundary key="jobs">
          <Suspense fallback={<p role="status">Loading jobs…</p>}>
            <Monitor hash={hash} />
          </Suspense>
        </LoadBoundary>
      )}
      {study && (
        <main className="results">
          <nav className="study-links" aria-label="Results by study">
            {studies.map((s) => (
              <a
                key={s.route}
                href={s === study ? hash : s.route}
                aria-current={s === study ? "page" : undefined}
              >
                {s.label}
              </a>
            ))}
          </nav>
          <LoadBoundary key={route}>
            <Suspense fallback={<p role="status">Loading results…</p>}>
              <study.View hash={hash} />
            </Suspense>
          </LoadBoundary>
        </main>
      )}
    </>
  );
}
