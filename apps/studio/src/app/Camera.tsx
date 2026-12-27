import { useEffect, useState } from "react";

const modes = [
  ["live", "Live recognition", "/", "See predictions from a verified local model as you sign."],
  [
    "accuracy",
    "Accuracy test",
    "/#/accuracy",
    "Follow sign prompts and review which signs the model recognized.",
  ],
  [
    "sessions",
    "Record & annotate",
    "/#/sessions",
    "Record and label clips locally. Recordings stay separate from Studio datasets.",
  ],
  [
    "replay",
    "Saved attempts",
    "/#/replay",
    "Open a saved attempt file and replay it with a compatible model.",
  ],
] as const;

const labels = {
  offline: "Camera tools are off",
  conflict: "Camera tools unavailable",
  missing: "Setup required",
  failed: "Startup failed",
  preview: "Preview only",
  recognition: "Ready",
};
type Mode = (typeof modes)[number][0];
type Action = Mode | "guide" | "start" | "check";
export type CameraBridge = (action: Action) => Promise<keyof typeof labels>;

const recovery = {
  offline:
    "Start the local tools to see which features are available. This won’t turn on your camera.",
  conflict:
    "Studio couldn’t verify the service on port 4176. Close the other service or restart an older copy of the camera tools, then check again.",
  missing:
    "Install the camera dependencies from the project folder with npm --prefix apps/demo ci, then try again.",
  failed: "Check the local camera dependencies and model files, then try starting the tools again.",
  unavailable: "Close and reopen Studio to load the camera controls.",
};

export function Camera() {
  const [index, select] = useState(0);
  const [mode, title, path, detail] = modes[index] ?? modes[0];
  const desktop = window.signlabDesktop;
  const camera = desktop?.camera;
  const [status, setStatus] = useState<keyof typeof labels | "unavailable" | "checking">(
    camera ? "checking" : "unavailable",
  );
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!camera) return;
    let active = true;
    void camera("check").then(
      (result) => {
        if (active) setStatus(result);
      },
      () => {
        if (active) setStatus("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [camera]);

  async function run(action: Action) {
    if (!camera || pending) return;
    setPending(action);
    setError("");
    try {
      setStatus(await camera(action));
    } catch {
      setError(
        action === "start" || action === "check"
          ? "Couldn’t reach the camera launcher. Reopen Studio and try again."
          : "Couldn’t open the tool. Check your default browser and try again.",
      );
    } finally {
      setPending(undefined);
    }
  }

  const preview = status === "preview";
  const online = preview || status === "recognition";
  const needsModel = mode === "accuracy" || mode === "replay";
  const canStart = status === "offline" || status === "failed" || status === "missing";
  const busy = !!pending || status === "checking";
  const openLabel = mode === "live" && preview ? "Open preview" : "Open " + title.toLowerCase();
  return (
    <main>
      <div className="heading">
        <h1>Camera lab</h1>
        <p className="lead">Camera tools open in your browser. You control camera access there.</p>
      </div>
      <div className="menuTabs">
        {modes.map(([key, name], i) => (
          <button key={key} aria-pressed={i === index} onClick={() => select(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className="box stack">
        <div className="between">
          <h2>{title}</h2>
          {desktop && (
            <span className="pill" role="status">
              {pending === "start"
                ? "Starting camera tools…"
                : status === "checking" || pending === "check"
                  ? "Checking availability…"
                  : status === "unavailable"
                    ? "Reopen Studio"
                    : labels[status]}
            </span>
          )}
        </div>
        {!desktop ? (
          <>
            <p>{detail}</p>
            <p>
              Start the separate recognition app on port 4176 first. Accuracy tests and replay
              require a verified model.
            </p>
            <div className="vrow">
              <a
                className="btn primary"
                href={"http://127.0.0.1:4176" + path}
                target="_blank"
                rel="noreferrer"
              >
                {mode === "live" ? "Local recognition" : title} ↗
              </a>
              <a href="http://127.0.0.1:4176/#/guide" target="_blank" rel="noreferrer">
                Camera guide ↗
              </a>
            </div>
          </>
        ) : (
          <>
            {status === "checking" || pending === "start" ? (
              <p>
                {pending === "start"
                  ? "Preparing the local tools. Your camera stays off."
                  : "Looking for the local camera tools."}
              </p>
            ) : !online ? (
              <>
                <p>{detail}</p>
                <p>{recovery[status]}</p>
              </>
            ) : preview && needsModel ? (
              <p>
                {title} requires a verified local model. You can still preview the camera or record
                clips.
              </p>
            ) : preview && mode === "live" ? (
              <p>You can preview the camera. Sign predictions need a verified local model.</p>
            ) : (
              <p>{detail}</p>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="vrow">
              {canStart && (
                <button className="primary" disabled={busy} onClick={() => void run("start")}>
                  {pending === "start" ? "Starting…" : "Start camera tools"}
                </button>
              )}
              {online &&
                (preview && needsModel ? (
                  <button className="primary" onClick={() => select(0)}>
                    Go to preview
                  </button>
                ) : (
                  <button className="primary" disabled={busy} onClick={() => void run(mode)}>
                    {openLabel} ↗
                  </button>
                ))}
              {online && (
                <button disabled={busy} onClick={() => void run("guide")}>
                  Camera guide ↗
                </button>
              )}
              {camera && (
                <button className="quiet" disabled={busy} onClick={() => void run("check")}>
                  Check again
                </button>
              )}
            </div>
            {preview && mode !== "sessions" && (
              <details>
                <summary>Why is recognition unavailable?</summary>
                <p>
                  The separate camera tools need a verified browser model and hand detector. Saving
                  a Studio checkpoint doesn’t install them. Restart the tools after installing the
                  files.
                </p>
              </details>
            )}
          </>
        )}
      </div>
    </main>
  );
}
