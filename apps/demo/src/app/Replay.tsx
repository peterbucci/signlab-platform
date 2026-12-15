import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { DiagnosticImportError, parseDiagnostics } from "../accuracy/diagnosticImport";
import { replayDiagnostics, type ReplayReport } from "../accuracy/diagnosticReplay";
import { prepareReplayInference, type ReplayInference } from "../inference/replayInference";
import { installedModels, modelNames } from "../modelBundle/comparisonModels";
import { Icon } from "./Icons";
import { ReplayResults } from "./ReplayResults";
import "./replay.css";

type State =
  | { phase: "preparing" | "running" | "discarded" }
  | { phase: "ready" | "failed"; error?: string }
  | { phase: "complete"; report: ReplayReport };

// Cap memory before decoding private JSON. A full 60-prompt, 60 FPS capture fits here.
const maxBytes = 64 * 1024 * 1024;

function useReplay() {
  const [state, setState] = useState<State>({ phase: "preparing" });
  const controller = useRef<AbortController | null>(null);
  const worker = useRef<ReplayInference | null>(null);
  const release = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    worker.current = null;
  }, []);
  const discard = useCallback(() => {
    release();
    setState({ phase: "discarded" });
  }, [release]);

  const prepare = useCallback(() => {
    release();
    const token = new AbortController();
    controller.current = token;
    void prepareReplayInference(token.signal).then(
      (engine) => {
        if (token.signal.aborted) return;
        worker.current = engine;
        setState({ phase: "ready" });
      },
      () => {
        if (token.signal.aborted) return;
        release();
        setState({
          phase: "failed",
          error: "Could not verify the local models. Check your installed exports and try again.",
        });
      },
    );
  }, [release]);

  useEffect(() => {
    prepare();
    window.addEventListener("pagehide", discard);
    return () => {
      window.removeEventListener("pagehide", discard);
      release();
    };
  }, [prepare, discard, release]);

  async function read(file: File) {
    const engine = worker.current;
    const signal = controller.current?.signal;
    if (!engine || !signal || state.phase !== "ready") return;
    setState({ phase: "running" });
    // Neither the File nor the parsed coordinates enter component state. Never
    // display native parse errors, which can contain private data from the file.
    let data;
    try {
      if (file.size > maxBytes)
        throw new DiagnosticImportError("Choose a diagnostic file up to 64 MiB.");
      const text = await file.text();
      if (signal.aborted) return;
      data = parseDiagnostics(JSON.parse(text));
    } catch (error) {
      if (!signal.aborted)
        setState({
          phase: "ready",
          error:
            error instanceof DiagnosticImportError
              ? error.message
              : "Could not read this file. Choose a diagnostic JSON download from Accuracy.",
        });
      return;
    }
    try {
      const report = await replayDiagnostics(data, engine, installedModels, signal);
      if (!signal.aborted) setState({ phase: "complete", report });
    } catch {
      if (!signal.aborted)
        setState({
          phase: "failed",
          error:
            "Replay stopped because a model could not score the saved input. No partial results were kept.",
        });
    } finally {
      for (const attempt of data.attempts) for (const frame of attempt.frames) frame.xyz?.fill(0);
      if (!signal.aborted) release();
    }
  }

  return {
    state,
    discard,
    read,
    retry: () => {
      setState({ phase: "preparing" });
      prepare();
    },
  };
}

export function Replay() {
  const { state, discard, read, retry } = useReplay();
  return (
    <main className="wrap accuracy replay">
      <div className="heading">
        <div>
          <h1>Gesture replay</h1>
          <p className="intro">
            Compare classifiers on the same saved hand movement, with the camera off.
          </p>
        </div>
        {state.phase === "complete" || state.phase === "running" ? (
          <button onClick={discard}>Discard replay</button>
        ) : (
          <span className="mode ready">
            <Icon name="lock" />
            Local only
          </span>
        )}
      </div>
      {state.phase === "complete" ? (
        <ReplayResults report={state.report} />
      ) : (
        <section className="panel replay-import">
          <div>
            <h2>Open a saved attempt or session</h2>
            <p className="tip">
              In <Link to="/accuracy">Accuracy</Link>, enable gesture review and choose{" "}
              <strong>Download attempt</strong> or <strong>Download diagnostics</strong>. The
              summary alone has no hand coordinates.
            </p>
            <p className="tip">
              Choose a private JSON file to start. Your file stays in this tab. Leaving clears the
              replay.
            </p>
            <div className="actions">
              {(state.phase === "ready" || state.phase === "preparing") && (
                <label className="replay-file">
                  Diagnostic JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={state.phase !== "ready"}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void read(file);
                    }}
                  />
                </label>
              )}
              {(state.phase === "discarded" || state.phase === "failed") && (
                <button className="primary" onClick={retry}>
                  Prepare models
                </button>
              )}
            </div>
            <p role="status" className="tip">
              {state.phase === "preparing" && "Preparing local models…"}
              {state.phase === "running" && "Checking diagnostics and replaying saved clips…"}
              {state.phase === "discarded" &&
                "Replay discarded. Prepare the models to open another file."}
            </p>
            {"error" in state && state.error && (
              <p role="alert" className="warning">
                {state.error}
              </p>
            )}
          </div>
          <div className="replay-models">
            <h2>Installed models</h2>
            <ul>
              {installedModels.map((id) => (
                <li key={id}>{modelNames[id]}</li>
              ))}
            </ul>
            <p className="tip">
              All use the original v1 features and the saved clip boundaries. Replay cannot test the
              hand tracker.
            </p>
          </div>
        </section>
      )}
      <p className="tip">For development diagnostics only. Keep sealed evaluation data separate.</p>
    </main>
  );
}
