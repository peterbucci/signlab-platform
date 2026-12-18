import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { Workspace } from "../features/plans/Workspace";
import { LoadBoundary } from "./LoadBoundary";

const Results = lazy(() => import("../features/comparison/Results"));
const LandmarkResults = lazy(() => import("../features/comparison/LandmarkResults"));

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const route = hash.split("?")[0];
  const landmarks = route === "#landmarks";
  const results = route === "#results" || landmarks;
  useEffect(() => {
    document.title = (results ? "Results" : "Feature plans") + " · SignLab Studio";
  }, [results]);

  return (
    <>
      <header>
        <div>
          <b>SignLab</b> Studio
        </div>
        <nav aria-label="Studio">
          <a href="#plans" aria-current={!results ? "page" : undefined}>
            Feature plans
          </a>
          <a href={results ? hash : "#results"} aria-current={results ? "page" : undefined}>
            Results
          </a>
        </nav>
        <span>Local workspace</span>
      </header>
      {/* Keep drafts, preview files and in-progress edits intact across navigation. */}
      <Workspace hidden={results} />
      {results && (
        <main className="results">
          <nav className="study-links" aria-label="Results by study">
            <a href={landmarks ? "#results" : hash} aria-current={!landmarks ? "page" : undefined}>
              Model architectures
            </a>
            <a href={landmarks ? hash : "#landmarks"} aria-current={landmarks ? "page" : undefined}>
              Landmark study
            </a>
          </nav>
          <LoadBoundary key={route}>
            <Suspense fallback={<p role="status">Loading results…</p>}>
              {landmarks ? <LandmarkResults hash={hash} /> : <Results hash={hash} />}
            </Suspense>
          </LoadBoundary>
        </main>
      )}
    </>
  );
}
