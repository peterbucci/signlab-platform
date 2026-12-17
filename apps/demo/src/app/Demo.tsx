import { useState } from "react";
import { Link } from "react-router-dom";

import { installedModels, isDesktopModel, modelNames } from "../modelBundle/comparisonModels";
import { experimentalAvailable } from "../modelBundle/experimental";
import { Button, Disclosure, Notice } from "../ui/Controls";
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
  const showModels = !!bundleStatus.active && installedModels.length > 0;
  const experimental = experimentalAvailable && demo.selection.experimental === true;
  const experimentalFailed = experimental && snapshot?.phase === "failed";
  const mode = previewOnly ? "Preview only" : ready ? "Recognition" : "Verifying model";
  const message = paused
    ? "Camera paused"
    : pending
      ? "Connecting camera…"
      : camera.status === "idle"
        ? "Camera is off"
        : "Camera unavailable";

  const explainStop =
    !busy && (camera.status !== "idle" || camera.message.startsWith("Camera stopped"));
  return (
    <main className="wrap live-demo">
      <div className="heading">
        <div>
          <h1>Live Recognition</h1>
          <p className="intro">
            {previewOnly
              ? "Start the camera to check your framing. This preview won’t predict signs."
              : "Start the camera, make one gesture and pause to see the model’s guess."}
          </p>
        </div>
        <span data-testid="mode" className={ready ? "mode ready" : "mode"} role="status">
          {ready && <Icon name="check" />}
          {mode}
        </span>
      </div>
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
            {!active && (
              <div className="placeholder">
                {!explainStop && <HandMark />}
                <h2>{message}</h2>
                {explainStop && <Notice tone="error">{camera.message}</Notice>}
              </div>
            )}
          </div>
          <div className="camera-actions">
            <span className={active ? "live indicator" : "indicator"} role="status">
              <i />
              {active ? "Live" : pending ? "Connecting" : paused ? "Paused" : "Offline"}
            </span>
            <Button variant="choice" aria-pressed={mirror} onClick={() => setMirror(!mirror)}>
              <Icon name="flip" />
              Mirror
            </Button>
            {(active || paused) && (
              <Button onClick={paused ? demo.resume : demo.pause}>
                {paused ? "Resume" : "Pause"}
              </Button>
            )}
            <Button
              variant={busy ? "danger" : "primary"}
              disabled={!busy && !demo.canStart}
              onClick={busy ? demo.stop : () => void demo.start()}
            >
              <Icon name={busy ? "stop" : "camera"} />
              {busy ? "Stop camera" : "Start camera"}
            </Button>
          </div>
          {active && camera.devices.length > 1 && (
            <label className="devices ui-field">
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
              Camera Help <Icon name="next" />
            </Link>
          </div>
          {(demo.retryAvailable ||
            demo.rollbackAvailable ||
            bundleStatus.source === "fallback" ||
            bundleStatus.cacheWarning) && (
            <Notice tone={demo.retryAvailable ? "error" : "info"} className="warning">
              {experimentalFailed
                ? "Recognition stopped during the experimental comparison. Check the local model and tracking files or switch back to the originals."
                : snapshot?.failureCode === "live.recognition.inference.stalled"
                  ? "Recognition took too long. Retry setup and start the camera again."
                  : snapshot?.phase === "failed"
                    ? "Recognition stopped. Check the model and tracking files, then retry setup."
                    : bundleStatus.failureReason}
              {bundleStatus.source === "fallback" && " Using a previously verified model."}
              {bundleStatus.cacheWarning}
              {experimentalFailed && (
                <Button
                  disabled={busy}
                  onClick={() => demo.selectModels({ ...demo.selection, experimental: false })}
                >
                  Use original models
                </Button>
              )}
              {demo.retryAvailable && <Button onClick={demo.retrySetup}>Retry setup</Button>}
              {demo.rollbackAvailable && (
                <Button onClick={() => void demo.restorePrevious()}>Restore previous model</Button>
              )}
            </Notice>
          )}
          {showModels && (
            <Disclosure label="Model settings" className="model-settings">
              <div className="model-controls">
                <label className="ui-field model-picker">
                  Model
                  <select
                    disabled={busy}
                    value={demo.selection.primary}
                    aria-describedby="model-hint"
                    onChange={(event) => {
                      const primary = event.target.value;
                      if (isDesktopModel(primary))
                        demo.selectModels({ ...demo.selection, primary });
                    }}
                  >
                    {installedModels.map((id) => (
                      <option key={id} value={id}>
                        {modelNames[id]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ui-field compare-toggle">
                  <input
                    type="checkbox"
                    checked={demo.selection.compare}
                    disabled={busy || installedModels.length < 2}
                    aria-describedby="model-hint"
                    onChange={(event) =>
                      demo.selectModels({ ...demo.selection, compare: event.target.checked })
                    }
                  />
                  {experimentalAvailable
                    ? "Compare all original models"
                    : "Compare on the same gesture"}
                </label>
                {experimentalAvailable && (
                  <label className="ui-field compare-toggle experimental-toggle">
                    <input
                      type="checkbox"
                      checked={experimental}
                      disabled={busy}
                      aria-describedby="model-hint"
                      onChange={(event) =>
                        demo.selectModels({ ...demo.selection, experimental: event.target.checked })
                      }
                    />
                    Compare with Dense + Attention v2 (experimental)
                  </label>
                )}
                <p id="model-hint">
                  {busy
                    ? "Stop the camera to change models."
                    : experimentalAvailable
                      ? "Select v2 to try the retrained model (seed 42) on the same gesture. Your original model stays primary."
                      : demo.selection.compare
                        ? "All installed models share one hand tracker and the same gesture."
                        : "Original desktop model. One hand, 30 FPS target."}
                </p>
              </div>
            </Disclosure>
          )}
        </section>
        <Results
          snapshot={snapshot}
          previewOnly={previewOnly}
          experimental={experimental}
          comparing={
            demo.selection.compare
              ? [
                  demo.selection.primary,
                  ...installedModels.filter((id) => id !== demo.selection.primary),
                ]
              : experimental
                ? [demo.selection.primary]
                : undefined
          }
        />
      </div>
    </main>
  );
}
