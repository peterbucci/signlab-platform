import type { ReactNode } from "react";
const sections = {
  "#jobs": {
    title: "Jobs & lineage",
    description: "Attempts stay attached to the experiment, including retries.",
  },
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

// Shared by the lazy route fallback and its connected view.
export function WorkspaceHeading({ route, children }: { route: string; children?: ReactNode }) {
  if (route !== "#datasets" && route !== "#library" && route !== "#compare" && route !== "#jobs")
    return null;
  const section = sections[route];
  return (
    <div className="heading between">
      <div>
        <div className="eyebrow">
          {route === "#datasets" || route === "#library" ? "Workspace resources" : "Workspace"}
        </div>
        <h1>{section.title}</h1>
        <p className="lead">{section.description}</p>
      </div>
      {route === "#datasets" && (
        <a className="btn" href="#experiments">
          Back to experiments →
        </a>
      )}
      {children}
    </div>
  );
}
