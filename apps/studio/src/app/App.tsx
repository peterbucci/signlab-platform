import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { Workspace } from "../features/plans/Workspace";
import { LoadBoundary } from "./LoadBoundary";

const Results = lazy(() => import("../features/comparison/Results"));

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const results = hash.split("?")[0] === "#results";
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
          <LoadBoundary>
            <Suspense fallback={<p role="status">Loading results…</p>}>
              <Results hash={hash} />
            </Suspense>
          </LoadBoundary>
        </main>
      )}
    </>
  );
}
