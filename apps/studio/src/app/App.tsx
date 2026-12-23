import { WorkspaceHeading } from "./WorkspaceHeading";
import { Chrome, Camera } from "./Chrome";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { request, Unpaired } from "../api/monitor";
import type { Study } from "../features/research/records";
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
  useLayoutEffect(() => {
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
  const [items, setItems] = useState<Study[]>();
  const [status, setStatus] = useState<string>();
  const updateIndex = useCallback((list?: Study[], problem?: string) => {
    setItems(list);
    setStatus(problem);
  }, []);
  const [session, refresh] = useState(0);
  // Research supplies its own verified list. The other views can open directly,
  // including while offline, without waiting on the private catalog.
  useEffect(() => {
    if (research) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]);
    void request<Study[]>("experiments", { signal })
      .then((list) => {
        if (!controller.signal.aborted) updateIndex(list);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          updateIndex(undefined, e instanceof Unpaired ? "Connect" : "Offline");
      });
    return () => controller.abort();
  }, [research, session, updateIndex]);
  const section = results ? "#results" : jobs ? "#jobs" : (route.split("/")[0] ?? "");
  const loading = (
    <main className={jobs ? "jobs" : section === "#datasets" ? "jobs research" : ""}>
      <WorkspaceHeading route={section} />
      <p role="status">Loading…</p>
    </main>
  );
  const selected = section === "#experiments" ? route.split("/")[1] : undefined;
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
      <Chrome route={section} items={items} current={selected} status={status} />
      {camera && <Camera />}
      {/* Keep drafts, preview files and in-progress edits intact across navigation. */}
      <Workspace experiments={items} hidden={!plans} />
      {research && (
        <LoadBoundary key="research">
          <Suspense fallback={loading}>
            <Research key={route} hash={route} updateIndex={updateIndex} />
          </Suspense>
        </LoadBoundary>
      )}
      {jobs && (
        <LoadBoundary key="jobs">
          <Suspense fallback={loading}>
            <Monitor
              hash={hash}
              paired={() => refresh((v) => v + 1)}
              denied={() => updateIndex(undefined, "Connect")}
            />
          </Suspense>
        </LoadBoundary>
      )}
      {study && (
        <main className="results">
          <div className="between heading">
            <strong>Research archive · Historical development validation</strong>
            <a href="#compare">Current experiments →</a>
          </div>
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
