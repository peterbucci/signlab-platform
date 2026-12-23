import { Chrome, Camera } from "./Chrome";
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
  const hash = useSyncExternalStore(subscribe, () => window.location.hash || "#experiments");
  const route = hash.split("?")[0] ?? "";
  const plans = route === "#plans";
  const camera = route === "#camera";
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);
  const study = studies.find((s) => s.route === route);
  const research =
    route === "#datasets" ||
    route === "#compare" ||
    route === "#library" ||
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
            : camera
              ? "Camera lab"
              : "Feature plans") + " · SignLab Studio";
  }, [results, jobs, research, camera]);

  return (
    <div className="shell">
      {!research && <Chrome key={route} route={results ? "#results" : jobs ? "#jobs" : route} />}
      {camera && <Camera />}
      {/* Keep drafts, preview files and in-progress edits intact across navigation. */}
      <Workspace hidden={!plans} />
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
      {!research && !camera && !plans && !jobs && !results && (
        <main>
          <h1>Workspace unavailable</h1>
          <a href="#experiments">Return to experiments</a>
        </main>
      )}
    </div>
  );
}
