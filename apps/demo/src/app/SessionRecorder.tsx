import { useEffect, useRef, useState } from "react";
import { useCameraSession } from "../camera/useCameraSession";
import { CaptureError, captureSupported, recordSession } from "../sessions/capture";
import { finishTake, picker, saveTiming } from "../sessions/files";
import { MediaError } from "../sessions/media";
import {
  permissionIssue,
  ReviewError,
  utcSeconds,
  type Permission,
  type Session,
} from "../sessions/session";
import { Icon } from "./Icons";

const cues = [
  "Get ready · rest your hands",
  "Hello",
  "No",
  "Please",
  "Thank you",
  "Yes",
  "Hello, then No · close together",
  "Please · slowly",
  "Thank you · quickly",
  "Lower your hand out of view",
  "Pause and rest your hands",
  "Move naturally without signing",
];

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function Preview({ stream }: { stream: MediaStream }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current!;
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [stream]);
  return <video ref={video} autoPlay muted playsInline aria-label="Unmirrored camera preview" />;
}

interface Task {
  stop: AbortController;
  discard: AbortController;
}
export function SessionRecorder({
  permission,
  ready,
  onOpen,
  onBusy,
}: {
  permission: Permission;
  ready: boolean;
  onOpen: (session: Session, notice: string, timingUnsaved?: boolean) => void;
  onBusy: (value: boolean) => void;
}) {
  const camera = useCameraSession(undefined, undefined, 30);
  const { stream, status } = camera.state;
  const [plan, setPlan] = useState("short");
  const [stage, setStage] = useState<"idle" | "choosing" | "recording" | "saving" | "verifying">(
    "idle",
  );
  const [error, setError] = useState("");
  const [progress, setProgress] = useState({ frames: 0, seconds: 0, percent: 0 });
  const task = useRef<Task | null>(null);
  const limit = plan === "short" ? 60 : 300;
  const guided = plan !== "free";
  const supported = captureSupported() && !!picker();
  const busy = stage !== "idle";
  const starting = status === "requesting";
  const settings = stream?.getVideoTracks()[0]?.getSettings();
  const compatible =
    settings?.width === 640 && settings.height === 480 && settings.frameRate === 30;

  useEffect(() => {
    onBusy(busy || starting || !!stream);
  }, [busy, starting, stream, onBusy]);

  useEffect(
    () => () => {
      task.current?.discard.abort();
      task.current = null;
    },
    [],
  );

  function end() {
    setStage("saving");
    task.current?.stop.abort();
  }

  async function record() {
    const select = picker();
    const track = stream?.getVideoTracks()[0];
    if (!select || !track || !ready || task.current) return;
    const op = { stop: new AbortController(), discard: new AbortController() };
    task.current = op;
    setStage("choosing");
    setProgress({ frames: 0, seconds: 0, percent: 0 });
    setError("");
    let saved = false;
    try {
      const folder = await select.call(window, { mode: "readwrite" });
      if (op.discard.signal.aborted) return;
      const issue = permissionIssue(permission, utcSeconds(new Date()));
      if (issue) throw new ReviewError(issue);
      const file = await folder.getFileHandle("take-" + crypto.randomUUID() + ".y4m", {
        create: true,
      });
      if (op.discard.signal.aborted) return;
      setStage("recording");
      const take = await recordSession(
        track,
        file,
        op.stop.signal,
        op.discard.signal,
        (frames, elapsed) => {
          if (op.discard.signal.aborted) return;
          const seconds = Math.floor(elapsed / 1e6);
          setProgress({ frames, seconds, percent: 0 });
        },
        limit,
      );
      saved = true;
      camera.stop();
      if (op.discard.signal.aborted) return;
      setStage("verifying");
      const session = await finishTake(take, permission, op.discard.signal, (percent) => {
        if (!op.discard.signal.aborted) setProgress((value) => ({ ...value, percent }));
      });
      if (op.discard.signal.aborted) return;
      let timingUnsaved = false;
      try {
        await saveTiming(folder, session);
      } catch {
        timingUnsaved = true;
      }
      if (!op.discard.signal.aborted)
        onOpen(
          session,
          timingUnsaved
            ? "Only the video was saved. Download a review now to keep its timing before leaving."
            : "Video and original timing saved together. Download a new review after marking intervals.",
          timingUnsaved,
        );
    } catch (reason) {
      if (op.discard.signal.aborted) return;
      if (
        reason instanceof CaptureError ||
        reason instanceof ReviewError ||
        reason instanceof MediaError
      )
        setError(reason.message);
      else if (!(reason instanceof DOMException && reason.name === "AbortError"))
        setError(
          saved
            ? "Could not verify the saved video. Check your private folder."
            : "Could not write to that folder. Choose a private folder with sufficient free space.",
        );
    } finally {
      if (task.current === op) {
        task.current = null;
        camera.stop();
        setStage("idle");
        onBusy(false);
      }
    }
  }

  return (
    <div className="session-capture">
      <div className="session-preview">
        {stream ? (
          <Preview stream={stream} />
        ) : (
          <div className="session-off">
            <Icon name={stage === "verifying" ? "lock" : "camera"} />
            <strong>{stage === "verifying" ? "Checking the recording" : "Camera off"}</strong>
            <span>
              {stage === "verifying"
                ? progress.percent + "% verified"
                : "640 × 480 · 30 FPS · No audio"}
            </span>
          </div>
        )}
        {stream && (
          <span className={"session-live" + (busy && stage !== "choosing" ? " recording" : "")}>
            {stage === "recording"
              ? "Recording · " + clock(progress.seconds)
              : stage === "saving"
                ? "Saving"
                : "Preview"}
          </span>
        )}
      </div>
      <div className="session-action">
        {stage === "recording" ? (
          <>
            <p className="session-kicker">
              {guided ? "Guided practice" : "Free recording"} · {clock(progress.seconds)} /{" "}
              {clock(limit)}
            </p>
            <h2 aria-live="polite">
              {guided
                ? cues[Math.floor(progress.seconds / 5) % cues.length]
                : "Sign at your own pace"}
            </h2>
            <progress aria-label="Recording time" value={progress.seconds} max={limit} />
            <p className="tip">
              {progress.frames} frames · {((progress.frames * 460806) / 1e6).toFixed(0)} MB
            </p>
            <button className="session-stop" onClick={end}>
              <Icon name="stop" /> Stop recording
            </button>
            <button
              className="session-plain"
              onClick={() => {
                task.current?.discard.abort();
                camera.stop();
                setError(
                  "Recording cancelled. Check the chosen folder for an empty or partial file.",
                );
              }}
            >
              Cancel recording
            </button>
          </>
        ) : busy ? (
          <>
            <h2 role="status">
              {stage === "choosing"
                ? "Choose a private folder"
                : stage === "verifying"
                  ? "Verifying frames and file integrity"
                  : "Finishing recording"}
            </h2>
            <p className="tip">Keep this page open until review begins.</p>
          </>
        ) : (
          <>
            <label className="session-field">
              Recording plan
              <select value={plan} onChange={(e) => setPlan(e.target.value)}>
                <option value="short">Guided practice · 1 min</option>
                <option value="pilot">Guided pilot · 5 min</option>
                <option value="free">Free recording · up to 5 min</option>
              </select>
            </label>
            <p className="tip">
              {guided
                ? "Follow a new cue every five seconds. Review what actually happened afterward."
                : "Record continuous signing, rest or ordinary movement. Mark each interval afterward."}
            </p>
            <p className="tip">
              Allow {limit === 60 ? "830 MB" : "4.15 GB"} for uncompressed video. Choose a private
              folder outside the repository for the video and timing file.
            </p>
            {!supported ? (
              <p role="alert">
                Use desktop Chrome or Edge on localhost for direct recording. You can still open an
                existing video.
              </p>
            ) : stream ? (
              <>
                <p className="tip">
                  {settings?.width} × {settings?.height} · {settings?.frameRate} FPS · Unmirrored
                </p>
                {!compatible && (
                  <p role="alert">Choose a camera that provides 640 × 480 at 30 FPS.</p>
                )}
                {camera.state.devices.length > 1 && (
                  <label className="session-field">
                    Camera
                    <select
                      disabled={status !== "active"}
                      value={camera.state.selectedDeviceId ?? ""}
                      onChange={(e) => void camera.switchCamera(e.target.value)}
                    >
                      {camera.state.devices.map((device) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {device.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="row">
                  <button
                    className="primary"
                    disabled={!ready || !compatible || status !== "active"}
                    onClick={() => void record()}
                  >
                    Record session
                  </button>
                  <button onClick={camera.stop}>Stop camera</button>
                </div>
              </>
            ) : (
              <>
                <button
                  className="primary"
                  disabled={!ready || starting || !camera.canRequest}
                  onClick={() => {
                    setError("");
                    void camera.start();
                  }}
                >
                  <Icon name="camera" />
                  Start camera
                </button>
                <p className="tip" role="status">
                  {status === "idle"
                    ? "Preview first. Recording starts only after you choose a folder."
                    : camera.state.message}
                </p>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
