import { steps } from "../features/research/records";
import { WorkspaceHeading } from "./WorkspaceHeading";
import "./skeleton.css";

type Layout =
  "experiments" | "catalog" | "jobs" | "list" | "panel" | "columns" | "equal" | "intake";

function Rows({ compact = false }: { compact?: boolean }) {
  return (
    <div className="sk-rows">
      <span className="sk-bar sk-title" />
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="sk-row">
          <div className="sk-lines">
            <span className="sk-bar" />
            <span className="sk-bar" />
          </div>
          {!compact && <span className="sk-bar sk-action" />}
        </div>
      ))}
    </div>
  );
}

function Panel() {
  return (
    <div className="sk-panel">
      <span className="sk-bar sk-title" />
      <span className="sk-bar sk-field" />
      <div className="sk-lines">
        <span className="sk-bar" />
        <span className="sk-bar" />
      </div>
      <div className="sk-metrics">
        <span className="sk-bar" />
        <span className="sk-bar" />
        <span className="sk-bar" />
      </div>
      <span className="sk-bar" />
    </div>
  );
}

function stageLayout(stage?: string): Layout {
  switch (stage) {
    case "prepare":
    case "evaluate":
      return "equal";
    case "model":
    case "train":
      return "columns";
    case "extract":
      return "intake";
    default:
      return "panel";
  }
}

export function Skeleton({
  label,
  layout,
  stage,
}: {
  label: string;
  layout?: Layout;
  stage?: string;
}) {
  layout ??= stageLayout(stage);
  const browser = layout === "catalog" || layout === "jobs";
  const list = layout === "list" || layout === "experiments";
  return (
    <div className="loading-skeleton" role="status">
      <span className="sk-label">{label}</span>
      <div aria-hidden="true">
        {stage && (
          <div className="flow sk-flow">
            {steps.map((step) => (
              <div key={step} className={step.toLowerCase() === stage ? "sk-current" : ""}>
                <span className="point" />
                <span>
                  {step}
                  <span className="sk-bar" />
                </span>
              </div>
            ))}
          </div>
        )}
        <div className={"sk-content sk-layout-" + layout}>
          {browser || list ? <Rows compact={browser} /> : <Panel />}
          {!list && layout !== "panel" && <Panel />}
        </div>
      </div>
    </div>
  );
}

function pendingView(section: string, id?: string, step = "dataset") {
  switch (section) {
    case "#jobs":
      return <Skeleton layout="jobs" label="Connecting to Studio…" />;
    case "#datasets":
      return <Skeleton layout="catalog" label="Loading datasets…" />;
    case "#library":
      return <Skeleton layout="catalog" label="Checking registered outputs…" />;
    case "#compare":
      return <Skeleton layout="list" label="Checking registered outputs…" />;
    default:
      if (!id || id === "new")
        return <Skeleton layout="experiments" label="Loading experiments…" />;
      if (step === "history") return <Skeleton layout="list" label="Loading revision history…" />;
      return <Skeleton stage={step} label="Loading experiment details…" />;
  }
}

// Use the same geometry while the route module and its private data load.
export function RouteSkeleton({ path }: { path: string }) {
  const [section = "", id, step = "dataset"] = path.split("/");
  const home = section === "#experiments" && (!id || id === "new");
  const experiment = section === "#experiments" && !home;
  const jobs = section === "#jobs";
  return (
    <main className={jobs ? "jobs" : section === "#datasets" || experiment ? "jobs research" : ""}>
      <WorkspaceHeading route={section} />
      {(home || experiment) && (
        <div className="heading between sk-heading">
          {home ? <h1>Experiments</h1> : <span className="sk-bar sk-title" aria-hidden="true" />}
          <span className="sk-bar sk-action" aria-hidden="true" />
        </div>
      )}
      {pendingView(section, id, step)}
    </main>
  );
}
