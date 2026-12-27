import { useEffect, useRef, useState, type ReactNode } from "react";
import { createSample } from "../features/research/createSample";
import { StudioMark } from "./StudioMark";
import "./startup.css";

type Result = { error?: string; assets?: boolean };
type SampleState = { error?: string };
type StartupPhase = "starting" | "installing";
declare global {
  interface Window {
    signlabDesktop?: Record<"start" | "install" | "sample", () => Promise<Result>> & {
      camera?: import("./Camera").CameraBridge;
      // An older native window can still reload the new frontend; reopen it to get the menu.
      onSampleRequested?: (callback: () => void) => () => void;
    };
  }
}

function SampleDialog({ state, close }: { state: SampleState; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="sampleTitle"
      onCancel={(event) => {
        event.preventDefault();
        if (state.error) close();
      }}
    >
      <div className="stack">
        <h2 id="sampleTitle">
          {state.error ? "Sample unavailable" : "Creating sample experiment"}
        </h2>
        {state.error ? (
          <>
            <p role="alert">{state.error}</p>
            <p>Retry from Studio → Developer tools → Create sample experiment.</p>
            <button className="btn" onClick={close}>
              Close
            </button>
          </>
        ) : (
          <p role="status">Preparing the generated dataset and saving a separate experiment.</p>
        )}
      </div>
    </dialog>
  );
}

function StartupScreen({
  error,
  phase,
  waiting,
  install,
}: {
  error: string;
  phase?: StartupPhase;
  waiting: boolean;
  install: () => void;
}) {
  const message =
    phase === "installing"
      ? waiting
        ? "Installing service images may take several minutes. Keep Studio open."
        : "Installing local services…"
      : waiting
        ? "Still waiting for local services. Keep Studio open."
        : "Starting local services…";
  return (
    <main className="startup">
      <div className="startup-content">
        <div className="startup-mark">
          <StudioMark size={64} />
        </div>
        <h1>SignLab Studio</h1>
        {error ? (
          <>
            <h2>Check local services</h2>
            <p role="alert">{error}</p>
            <div className="vrow startup-actions">
              <button className="btn primary" onClick={() => location.reload()}>
                Retry connection
              </button>
              <button className="btn" onClick={install}>
                Install service images
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="startup-spinner" aria-hidden="true" />
            <p role="status" className="startup-status">
              {message}
            </p>
          </>
        )}
      </div>
    </main>
  );
}

export function Desktop({ children }: { children: ReactNode }) {
  const desktop = window.signlabDesktop;
  const [phase, setPhase] = useState<StartupPhase | undefined>("starting");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [sample, setSample] = useState<SampleState>();
  useEffect(() => {
    if (!desktop?.onSampleRequested) return;
    let active = true;
    let running = false;
    const unsubscribe = desktop.onSampleRequested(() => {
      if (running || !active) return;
      running = true;
      setSample({});
      void createSample(() => desktop.sample())
        .then((result) => {
          if (!active) return;
          if (result.experimentId) {
            setSample(undefined);
            location.hash = "#experiments/" + result.experimentId + "/extract";
          } else setSample({ error: result.error ?? "Could not create the sample." });
        })
        .catch(() => {
          if (active)
            setSample({
              error: "Could not confirm the sample. Check the local services and retry.",
            });
        })
        .finally(() => {
          running = false;
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop]);
  // The native bridge reports completion, not individual service phases. A
  // delayed message acknowledges the wait without inventing progress.
  useEffect(() => {
    if (!desktop || !phase || error) return;
    const timer = window.setTimeout(() => setWaiting(true), 8000);
    return () => window.clearTimeout(timer);
  }, [desktop, phase, error]);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void desktop
      .start()
      .then((result) => {
        if (active) {
          setPhase(undefined);
          setError(result.error ?? "");
        }
      })
      .catch(() => {
        if (active) {
          setPhase(undefined);
          setError("Could not reach the local launcher.");
        }
      });
    return () => {
      active = false;
    };
  }, [desktop]);
  const content =
    !desktop || (!error && !phase) ? (
      children
    ) : (
      <StartupScreen
        error={error}
        phase={phase}
        waiting={waiting}
        install={() => {
          setError("");
          setPhase("installing");
          setWaiting(false);
          void desktop.install().then(
            (result) => {
              setPhase(undefined);
              setError(result.error ?? "");
            },
            () => {
              setPhase(undefined);
              setError("Setup interrupted. Check Docker Desktop and retry.");
            },
          );
        }}
      />
    );
  return (
    <>
      {content}
      {sample && <SampleDialog state={sample} close={() => setSample(undefined)} />}
    </>
  );
}
