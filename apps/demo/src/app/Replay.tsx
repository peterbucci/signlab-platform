import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { benchmarkBoundaries, type BoundaryReport } from "../accuracy/boundaryBenchmark";
import { DiagnosticImportError, parseDiagnostics } from "../accuracy/diagnosticImport";
import { replayDiagnostics, type ReplayReport } from "../accuracy/diagnosticReplay";
import { prepareReplayInference, type ReplayInference } from "../inference/replayInference";
import { installedModels, modelNames } from "../modelBundle/comparisonModels";
import { BoundaryResults } from "./BoundaryResults";
import { Icon } from "./Icons";
import { ReplayResults } from "./ReplayResults";
import "./replay.css";

type State =
  | { phase: "preparing" | "discarded" }
  | { phase: "running"; progress?: { completed: number; total: number } }
  | { phase: "ready" | "failed"; error?: string; next?: "test" | "recording" }
  | { phase: "benchmark"; report: BoundaryReport }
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

  async function read(file: File, benchmark: boolean) {
    const engine = worker.current;
    const signal = controller.current?.signal;
    if (!engine || !signal || state.phase !== "ready") return;
    setState({ phase: "running" });
    // Neither the File nor the parsed coordinates enter component state. Never
    // display native parse errors, which can contain private data from the file.
    let data;
    try {
      if (/\.(y4m|mp4|webm|mov)$/i.test(file.name) || file.type.startsWith("video/")) {
        setState({
          phase: "ready",
          error:
            "A video cannot be scored here. For a SignLab video, open the Y4M and its review JSON together.",
          next: "recording",
        });
        return;
      }
      if (file.size > maxBytes)
        throw new DiagnosticImportError("Choose a diagnostic file up to 64 MiB.");
      const text = await file.text();
      if (signal.aborted) return;
      const parsed: unknown = JSON.parse(text);
      // Use known format tags only to explain a wrong file. Always validate
      // diagnostic content independently before passing it to a model.
      if (parsed && typeof parsed === "object" && "format" in parsed) {
        switch (parsed.format) {
          case "signlab-session-review/1":
          case "signlab-sessions/1":
            setState({
              phase: "ready",
              error:
                "This file describes a video. To continue labeling, select the original Y4M and its latest review JSON together.",
              next: "recording",
            });
            return;
          case "signlab-guided-accuracy/1":
          case "signlab-paired-analysis/1":
          case "signlab-boundary-benchmark/1":
            setState({
              phase: "ready",
              error:
                "This report has no hand coordinates. Choose Download attempt or Download diagnostics from a test with gesture review enabled.",
              next: "test",
            });
            return;
        }
      }
      data = parseDiagnostics(parsed);
      if (benchmark && data.models.length !== 3)
        throw new DiagnosticImportError(
          "Choose development diagnostics recorded with all three models, or uncheck the benchmark to replay saved clips.",
        );
    } catch (error) {
      if (!signal.aborted)
        setState({
          phase: "ready",
          error:
            error instanceof DiagnosticImportError
              ? error.message
              : "Could not read this file. Choose a diagnostic JSON from Guided Recognition Test.",
        });
      return;
    }
    try {
      if (benchmark) {
        const report = await benchmarkBoundaries(data, engine, signal, (completed, total) => {
          if (!signal.aborted) setState({ phase: "running", progress: { completed, total } });
        });
        if (!signal.aborted) setState({ phase: "benchmark", report });
      } else {
        const report = await replayDiagnostics(data, engine, installedModels, signal);
        if (!signal.aborted) setState({ phase: "complete", report });
      }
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
  const [benchmark, setBenchmark] = useState(false);
  const canBenchmark = installedModels.length === 3;
  return (
    <main className="wrap accuracy replay">
      <div className="heading">
        <div>
          <h1>Re-evaluate Saved Attempts</h1>
          <p className="intro">
            Compare how the installed models recognize the same saved movement. The camera stays
            off.
          </p>
        </div>
        {state.phase === "complete" || state.phase === "benchmark" || state.phase === "running" ? (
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
      ) : state.phase === "benchmark" ? (
        <BoundaryResults report={state.report} />
      ) : (
        <section className="panel replay-import">
          <div>
            <h2>Open a guided test download</h2>
            <p className="tip" id="diagnostic-input-help">
              Choose a JSON file with hand coordinates from <strong>Download attempt</strong> or{" "}
              <strong>Download diagnostics</strong>. Score summaries and video recordings won’t
              work. Your file stays in this tab.
            </p>
            <p className="tip">
              Need a file? In <Link to="/accuracy">Guided Recognition Test</Link>, turn on{" "}
              <strong>Review gestures after the test</strong> before you begin. Save the diagnostics
              from the results.
            </p>
            {(state.phase === "ready" || state.phase === "preparing") && (
              <div className="boundary-option">
                <label className="compare-toggle">
                  <input
                    type="checkbox"
                    checked={benchmark}
                    disabled={!canBenchmark}
                    aria-describedby="boundary-help"
                    onChange={(event) => setBenchmark(event.target.checked)}
                  />
                  Benchmark gesture boundaries
                </label>
                <p id="boundary-help" className="tip">
                  {canBenchmark
                    ? "Test different start and stop rules. Use only approved development recordings with all three models."
                    : "Install all three original models to compare start and stop rules."}
                </p>
              </div>
            )}
            <div className="actions">
              {(state.phase === "ready" || state.phase === "preparing") && (
                <label className="replay-file">
                  Diagnostic JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    aria-describedby="diagnostic-input-help"
                    disabled={state.phase !== "ready"}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void read(file, benchmark);
                    }}
                  />
                </label>
              )}
              {(state.phase === "discarded" || state.phase === "failed") && (
                <button
                  className="primary"
                  onClick={() => {
                    setBenchmark(false);
                    retry();
                  }}
                >
                  Prepare models
                </button>
              )}
            </div>
            <p role="status" className="tip">
              {state.phase === "preparing" && "Preparing local models…"}
              {state.phase === "running" &&
                (state.progress
                  ? `Compared ${state.progress.completed} of ${state.progress.total} detector settings.`
                  : benchmark
                    ? "Checking the original detector against the recording."
                    : "Checking diagnostics and replaying saved clips…")}
              {state.phase === "discarded" &&
                "Replay discarded. Prepare the models to open another file."}
            </p>
            {"error" in state && state.error && (
              <p role="alert" className="warning">
                {state.error}{" "}
                {state.next === "recording" && <Link to="/sessions">Record &amp; Annotate</Link>}
                {state.next === "test" && <Link to="/accuracy">Guided Recognition Test</Link>}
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
              {benchmark
                ? "The benchmark keeps v1 features fixed while it varies gesture boundaries. Live settings stay unchanged."
                : "All use the original v1 features and the saved clip boundaries. Replay cannot test the hand tracker."}
            </p>
          </div>
        </section>
      )}
      <p className="tip">For development diagnostics only. Keep sealed evaluation data separate.</p>
    </main>
  );
}
