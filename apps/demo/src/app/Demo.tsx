import { useState } from "react";
import { Link } from "react-router-dom";

import {
  alternatives,
  isAlternative,
  modelNames,
  recognitionProfile,
} from "../modelBundle/comparisonModels";
import { benchmarkTiming } from "../performance/benchmark";
import { HandMark, Icon } from "./Icons";
import { Results } from "./Results";
import { useLiveDemo } from "./useLiveDemo";

export function Demo() {
  const { videoRef, ...demo } = useLiveDemo({ timing: benchmarkTiming });
  const { camera, bundleStatus, snapshot, previewOnly } = demo;
  const [mirror, setMirror] = useState(true);
  const active = camera.status === "active";
  const paused = camera.status === "paused";
  const pending = camera.status === "requesting" || camera.status === "switching";
  const busy = active || paused || pending;
  const ready = !!bundleStatus.active && !previewOnly;
  const desktop = recognitionProfile(demo.selection).desktop;
  const showModels = !!bundleStatus.active && alternatives.length > 0;
  const mode = previewOnly ? "Preview only" : ready ? "Recognition" : "Verifying model";
  const message = paused
    ? "Camera paused"
    : pending
      ? "Connecting camera…"
      : camera.status === "idle"
        ? "Camera is off"
        : "Camera unavailable";

  return (
    <main className={showModels ? "wrap with-models" : "wrap"}>
      <div className="heading">
        <div>
          <h1>Gesture recognition</h1>
          {!showModels && <p className="intro">Try one of five gestures using your webcam.</p>}
        </div>
        <span data-testid="mode" className={ready ? "mode ready" : "mode"} role="status">
          {ready && <Icon name="check" />}
          {mode}
        </span>
      </div>
      {showModels && (
        <div className="model-controls">
          <label className="model-picker">
            Model
            <select
              disabled={busy}
              value={demo.selection.primary}
              aria-describedby="model-hint"
              onChange={(event) => {
                const primary = event.target.value;
                if (primary === "tcn" || isAlternative(primary))
                  demo.selectModels({ ...demo.selection, primary });
              }}
            >
              <option value="tcn">{modelNames.tcn}</option>
              {alternatives.map((id) => (
                <option key={id} value={id}>
                  {modelNames[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="compare-toggle">
            <input
              type="checkbox"
              checked={demo.selection.compare}
              disabled={busy || desktop}
              aria-describedby="model-hint"
              onChange={(event) =>
                demo.selectModels({ ...demo.selection, compare: event.target.checked })
              }
            />
            Compare on the same gesture
          </label>
          <p id="model-hint">
            {busy
              ? "Stop the camera to change models."
              : desktop
                ? "One hand, 30 FPS target. Choose TCN or GRU to compare models."
                : demo.selection.compare
                  ? "Compares all models on the same clip using two-hand tracking at 20 FPS."
                  : demo.selection.primary === "attention-gru"
                    ? "Uses hands and body position. Keep your shoulders in view."
                    : "Uses hand movement and can recognize other motion."}
          </p>
        </div>
      )}
      <div className="workspace">
        <section aria-label="Camera" className="camera">
          <div className="view">
            <video
              ref={videoRef}
              aria-label="Camera preview"
              muted
              playsInline
              autoPlay
              hidden={!active}
              className={mirror ? "mirrored" : ""}
            />
            <div className="toolbar">
              <span className={active ? "live indicator" : "indicator"}>
                <i />
                {active ? "Live" : pending ? "Connecting" : paused ? "Paused" : "Offline"}
              </span>
              <button type="button" aria-pressed={mirror} onClick={() => setMirror(!mirror)}>
                <Icon name="flip" />
                Mirror
              </button>
            </div>
            {!active && (
              <div className="placeholder">
                <HandMark />
                <h2>{message}</h2>
                {!busy &&
                  (camera.status !== "idle" || camera.message.startsWith("Camera stopped")) && (
                    <p role="alert">{camera.message}</p>
                  )}
                {!busy && (
                  <button
                    className="primary"
                    disabled={!demo.canStart}
                    onClick={() => void demo.start()}
                  >
                    <Icon name="camera" />
                    Start camera
                  </button>
                )}
              </div>
            )}
            {busy && (
              <div className="controls">
                {!pending && (
                  <button onClick={paused ? demo.resume : demo.pause}>
                    {paused ? "Resume" : "Pause"}
                  </button>
                )}
                <button onClick={demo.stop}>
                  <Icon name="stop" />
                  Stop camera
                </button>
              </div>
            )}
          </div>
          {active && camera.devices.length > 1 && (
            <label className="devices">
              Camera{" "}
              <select
                value={camera.selectedDeviceId ?? ""}
                onChange={(event) => void demo.switchCamera(event.target.value)}
              >
                {camera.devices.map(({ deviceId, label }, index) => (
                  <option key={deviceId} value={deviceId}>
                    {label || "Camera " + String(index + 1)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="under">
            <span>
              <Icon name="lock" />
              Your video stays in this tab.
            </span>
            <Link to="/guide">
              Camera guide <Icon name="next" />
            </Link>
          </div>
          {(demo.retryAvailable ||
            demo.rollbackAvailable ||
            bundleStatus.source === "fallback" ||
            bundleStatus.cacheWarning) && (
            <div className="warning" role="status">
              {snapshot?.failureCode === "live.recognition.inference.stalled"
                ? "Recognition took too long. Retry setup and start the camera again."
                : snapshot?.phase === "failed"
                  ? "Recognition stopped. Check the model and tracking files, then retry setup."
                  : bundleStatus.failureReason}
              {bundleStatus.source === "fallback" && " Using a previously verified model."}
              {bundleStatus.cacheWarning}
              {demo.retryAvailable && <button onClick={demo.retrySetup}>Retry setup</button>}
              {demo.rollbackAvailable && (
                <button onClick={() => void demo.restorePrevious()}>Restore previous model</button>
              )}
            </div>
          )}
        </section>
        <Results snapshot={snapshot} previewOnly={previewOnly} />
      </div>
    </main>
  );
}
