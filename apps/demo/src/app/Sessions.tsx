import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { installedModels } from "../modelBundle/comparisonModels";
import { downloadPrivate, openSession } from "../sessions/files";
import { MediaError } from "../sessions/media";
import {
  clockStats,
  draft,
  exportIssue,
  manifest,
  permissionIssue,
  purposes,
  ReviewError,
  sourceId,
  utcSeconds,
  type Permission,
  type Session,
} from "../sessions/session";
import { Icon } from "./Icons";
import { SessionEditor } from "./SessionEditor";
import { SessionRecorder } from "./SessionRecorder";
import "./sessions.css";

type Open = (session: Session, notice: string, timingUnsaved?: boolean) => void;

function useSessionWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    // Hash navigation within the demo never fires beforeunload.
    function leave(e: MouseEvent) {
      if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const link = e.target instanceof Element && e.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.download || link.href === location.href)
        return;
      if (
        !window.confirm(
          "Leave this session? Any recording in progress and unsaved edits will be lost.",
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", leave, true);
    };
  }, [active]);
}

function localToUTC(value: string) {
  const date = new Date(value + "Z");
  return Number.isNaN(date.getTime()) ? "" : utcSeconds(date);
}

function OpenRecording({
  permission,
  ready,
  onOpen,
  onBusy,
}: {
  permission: Permission;
  ready: boolean;
  onOpen: Open;
  onBusy: (value: boolean) => void;
}) {
  const [date, setDate] = useState("");
  const [start, setStart] = useState("0");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function read(files: File[]) {
    if (!ready || active.current || !files.length) return;
    const op = new AbortController();
    active.current = op;
    setError("");
    setProgress(0);
    onBusy(true);
    try {
      const session = await openSession(
        files,
        permission,
        localToUTC(date),
        start,
        op.signal,
        setProgress,
      );
      if (!op.signal.aborted)
        onOpen(
          session,
          files.length === 2
            ? "Video and saved timing match. Check your intervals before exporting."
            : "Check the original video timing before you sign off on this review.",
        );
    } catch (reason) {
      if (!op.signal.aborted)
        setError(
          reason instanceof ReviewError || reason instanceof MediaError
            ? reason.message
            : "Unable to open these files. Choose an approved local recording.",
        );
    } finally {
      if (active.current === op && !op.signal.aborted) {
        setProgress(null);
        active.current = null;
        onBusy(false);
      }
    }
  }
  return (
    <div className="session-open">
      <h2>Continue a review</h2>
      <p className="tip" id="recording-input-help">
        Select the original Y4M video and its latest review JSON together. Use the same permission
        details as before. The video stays on this device.
      </p>
      {installedModels.length > 0 && (
        <p className="tip">
          For hand coordinates saved from a guided test, use{" "}
          <Link to="/replay">Re-evaluate Saved Attempts</Link>.
        </p>
      )}
      <details>
        <summary>Opening an external Y4M without a review file?</summary>
        <p className="tip">
          Use an approved 640 × 480 progressive 4:2:0 source, up to five minutes. Use a short ID
          like take-01.y4m. Historical 20 FPS material stays separate.
        </p>
        <div className="session-fields">
          <label className="session-field">
            Recorded at (UTC)
            <input
              type="datetime-local"
              step="1"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="session-field">
            Source start (µs)
            <input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
        </div>
      </details>
      <label className="session-field">
        Session files
        <input
          type="file"
          accept=".y4m,.json"
          aria-describedby="recording-input-help"
          multiple
          disabled={!ready || progress !== null}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void read(files);
          }}
        />
      </label>
      {progress !== null && (
        <div className="row">
          <p role="status">Checking local files · {progress}%</p>
          <button
            onClick={() => {
              active.current?.abort();
              active.current = null;
              setProgress(null);
              onBusy(false);
            }}
          >
            Cancel check
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Setup({ onOpen }: { onOpen: Open }) {
  const [mode, setMode] = useState<"record" | "open">("record");
  const [signer, setSigner] = useState("");
  const [reference, setReference] = useState("");
  const [expiry, setExpiry] = useState("");
  const [use, setUse] = useState<Permission["use"]>("pilot");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const permission = { signer, reference, expiresAt: expiry + "T00:00:00Z", use };
  const issue = permissionIssue(permission, utcSeconds(new Date()));
  const ready = confirmed && !issue;
  useSessionWarning(busy);
  const actions = { permission, ready, onOpen, onBusy: setBusy };
  return (
    <>
      <div className="heading">
        <div>
          <h1>Record &amp; Annotate</h1>
          <p className="intro">
            {mode === "record"
              ? "Confirm permission, record a video, then mark where each sign starts and ends."
              : "Confirm permission, then open your video and review file to continue labeling."}
          </p>
        </div>
        <div className="session-mode" role="group" aria-label="Session source">
          <button
            disabled={busy}
            aria-pressed={mode === "record"}
            onClick={() => setMode("record")}
          >
            Record video
          </button>
          <button disabled={busy} aria-pressed={mode === "open"} onClick={() => setMode("open")}>
            Open recording
          </button>
        </div>
      </div>
      <section className="panel session-setup">
        <fieldset
          disabled={busy}
          onChange={() => {
            if (confirmed) setConfirmed(false);
          }}
        >
          <legend>Permission and purpose</legend>
          <p className="tip">
            Use stable private IDs from your approval record. Keep names and consent documents
            separate.
          </p>
          <div className="session-fields">
            <label className="session-field">
              Signer ID
              <input
                value={signer}
                maxLength={96}
                autoComplete="off"
                spellCheck={false}
                placeholder="e.g. s01"
                onChange={(e) => setSigner(e.target.value)}
              />
            </label>
            <label className="session-field">
              Approval ID
              <input
                value={reference}
                maxLength={96}
                autoComplete="off"
                spellCheck={false}
                placeholder="e.g. a01"
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
            <label className="session-field">
              Retention ends (UTC)
              <input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            </label>
            <label className="session-field">
              Permitted use
              <select value={use} onChange={(e) => setUse(e.target.value as Permission["use"])}>
                {Object.entries(purposes).map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {use === "evaluation" && (
            <p className="session-caution">
              Reserve this recording for sealed evaluation. Keep its signer and files separate from
              development. Never use it to choose settings.
            </p>
          )}
          {use === "confirmation" && (
            <p className="session-caution">
              Use a fresh recording only after freezing the settings. Keep tuning and sealed
              recordings separate.
            </p>
          )}
        </fieldset>
        <label className="session-check">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I have verified current permission for this use, video retention, derived features and
          model evaluation. Retention ends at 00:00 UTC on the selected date.
        </label>
        {confirmed && issue && <p role="alert">{issue}</p>}
      </section>
      <section className="panel session-work">
        {mode === "record" ? <SessionRecorder {...actions} /> : <OpenRecording {...actions} />}
      </section>
    </>
  );
}

function Review({
  initial,
  notice,
  timingUnsaved,
  onClose,
}: {
  initial: Session;
  notice: string;
  timingUnsaved: boolean;
  onClose: () => void;
}) {
  const [session, setSession] = useState(initial);
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(timingUnsaved);
  const [confirmed, setConfirmed] = useState(false);
  const [feedback, setFeedback] = useState("");
  const { media, permission, intervals } = session;
  const problem = exportIssue(session);
  const id = sourceId(media.file);
  const stats = clockStats(media);
  useSessionWarning(dirty || pending);
  function save(final: boolean) {
    const version = permission.use + "-" + crypto.randomUUID();
    try {
      const issue = permissionIssue(permission, session.capturedAt);
      if (issue) throw new ReviewError(issue);
      if (final) {
        const data = manifest(session, confirmed, version);
        downloadPrivate(id + "-" + version + ".sessions.private.json", data);
        setFeedback(
          "Save the manifest beside the video. Keep the review file with it for future edits.",
        );
      } else {
        downloadPrivate(id + "-" + version + ".review.private.json", draft(session));
        setDirty(false);
        setFeedback("Keep this review JSON with the Y4M. Reopen both files together to continue.");
      }
    } catch (reason) {
      setFeedback(
        reason instanceof ReviewError
          ? reason.message
          : "Unable to export this file. Keep this tab open and try again.",
      );
    }
  }
  return (
    <>
      <div className="heading">
        <div>
          <h1>Review recording</h1>
          <p className="intro">
            {purposes[permission.use]} · {media.frames.toLocaleString()} frames · {media.fps} FPS ·{" "}
            {media.timestampsUs ? "Camera timestamps" : "Original file clock"}
          </p>
        </div>
        <div className="row">
          <button
            onClick={() => {
              if (
                !(dirty || pending) ||
                window.confirm(
                  "Close without downloading your latest edits? Saved files will remain on disk.",
                )
              )
                onClose();
            }}
          >
            Close session
          </button>
          <button className="primary" disabled={pending} onClick={() => save(false)}>
            Download review
          </button>
        </div>
      </div>
      <div className="session-info">
        <p role="status">{feedback || notice}</p>
        {media.timestampsUs && (
          <p className="tip">
            {stats.irregular} irregular frame gaps · Peak timing drift{" "}
            {(stats.driftUs / 1000).toFixed(1)} ms
          </p>
        )}
        {pending && <p className="tip">Save or cancel the current interval to enable downloads.</p>}
      </div>
      <SessionEditor
        media={media}
        intervals={intervals}
        onPendingChange={setPending}
        onChange={(rows) => {
          setSession({ ...session, intervals: rows });
          setConfirmed(false);
          setFeedback("");
          setDirty(true);
        }}
      />
      <section className="panel session-final">
        <h2>Prepare for offline evaluation</h2>
        <p className="tip">
          Only reviewed intervals count. Unmarked time stays unknown. Choose Download review to
          resume later. Export manifest saves the labels and timing for offline video evaluation.
        </p>
        {problem ? (
          <p className="session-caution">{problem}</p>
        ) : (
          <label className="session-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I checked the video against the original at the beginning, middle and end. It is
            unmirrored, continuous, native 30 FPS and correctly timed. I verified all labels,
            permissions and separation from other uses.
          </label>
        )}
        <button
          className="primary"
          disabled={!!problem || !confirmed || pending}
          onClick={() => save(true)}
        >
          Export manifest
        </button>
        {feedback && <p className="tip">{feedback}</p>}
      </section>
    </>
  );
}

export function Sessions() {
  const [open, setOpen] = useState<{
    session: Session;
    notice: string;
    timingUnsaved: boolean;
  } | null>(null);
  return (
    <main className="wrap session-page">
      {open ? (
        <Review
          initial={open.session}
          notice={open.notice}
          timingUnsaved={open.timingUnsaved}
          onClose={() => setOpen(null)}
        />
      ) : (
        <Setup
          onOpen={(session, notice, timingUnsaved = false) =>
            setOpen({ session, notice, timingUnsaved })
          }
        />
      )}
      <p className="tip session-footer">
        <Icon name="lock" />
        Local only. Leaving clears the workspace. Saved recordings and reviews stay on disk until
        you remove them.
      </p>
    </main>
  );
}
