import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";

import { gestures } from "../accuracy/guidedTest";
import { drawFrame } from "../sessions/media";
import {
  frameUs,
  validateInterval,
  type Interval,
  type Scenario,
  type SessionMedia,
} from "../sessions/session";
import { Icon } from "./Icons";
import { prompts } from "./prompts";
import "./sessionEditor.css";

type Label = Interval["label"];
type Marker = "first" | "last";
type Selection = Record<Marker, number | null>;
type PlayerHandle = { seek: (index: number) => void };
type Cursor = { index: number; play?: { through: number; originMs: number } };

const scenarios: Record<Scenario, string> = {
  fast: "Fast",
  slow: "Slow",
  close: "Closely spaced",
  lost_hands: "Hand lost",
  idle: "Idle",
  pause: "Pause",
  unrelated: "Unrelated movement",
};
const options: Label[] = [...gestures, "inactive", "other"];

function labelText(label: Label) {
  if (label === "inactive") return "Inactive";
  if (label === "other") return "Other movement";
  return prompts[label][0];
}

function allowedTags(label: Label): Scenario[] {
  if (label === "inactive") return ["idle", "pause", "lost_hands"];
  if (label === "other") return ["unrelated", "lost_hands"];
  return ["fast", "slow", "close", "lost_hands"];
}

function time(us: number) {
  const ms = Math.round(us / 1000);
  const minutes = Math.floor(ms / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return String(minutes).padStart(2, "0") + ":" + seconds;
}

function duration(media: SessionMedia, first: number, last: number) {
  return frameUs(media, last + 1) - frameUs(media, first);
}

function reviewed(row: Interval) {
  return row.reviewed && !row.truncated;
}

function FramePlayer({
  media,
  intervals,
  first,
  last,
  onMark,
  ref,
}: Selection & {
  media: SessionMedia;
  intervals: readonly Interval[];
  onMark: (edge: Marker, index: number) => void;
  ref: Ref<PlayerHandle>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const [cursor, setCursor] = useState<Cursor>({ index: 0 });
  const [drawn, setDrawn] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const { index, play } = cursor;
  const ready = drawn === index;
  const end = media.frames - 1;
  const elapsed = (i: number) => frameUs(media, i) - frameUs(media, 0);
  const hasRange = first !== null && last !== null && first <= last;

  useImperativeHandle(
    ref,
    () => ({
      seek(index) {
        setCursor({ index });
        slider.current?.focus();
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const request = new AbortController();
    void drawFrame(media, index, canvas.current!, request.signal).then(
      () => {
        if (!request.signal.aborted) setDrawn(index);
      },
      () => {
        if (request.signal.aborted) return;
        setCursor({ index });
        setDrawn(-1);
      },
    );
    return () => request.abort();
  }, [media, index]);

  useEffect(() => {
    const pause = () => {
      if (document.hidden) setCursor(({ index }) => ({ index }));
    };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, []);

  // Advance after each draw, using the original frame clock to avoid accumulating
  // rounding and I/O delay. A slow disk can slow review but never skips a frame.
  useEffect(() => {
    if (!play || !ready) return;
    const next = index + 1;
    const dueMs = play.originMs + frameUs(media, next) / (1000 * rate);
    const id = window.setTimeout(
      () => {
        setCursor((current) =>
          current === cursor
            ? { index: next, play: next < play.through ? play : undefined }
            : current,
        );
      },
      Math.max(0, dueMs - performance.now()),
    );
    return () => window.clearTimeout(id);
  }, [cursor, index, media, play, rate, ready]);

  function start(from: number, through: number) {
    const originMs = performance.now() - frameUs(media, from) / (1000 * rate);
    setCursor({ index: from, play: from < through ? { through, originMs } : undefined });
  }

  function toggle() {
    if (play) setCursor({ index });
    else if (ready) start(index === end ? 0 : index, end);
  }

  function mark(edge: Marker) {
    if (!ready) return;
    setCursor({ index });
    onMark(edge, index);
  }

  const span = (from: number, to: number) => ({
    left: (100 * from) / media.frames + "%",
    width: (100 * (to - from + 1)) / media.frames + "%",
  });

  return (
    <section className="panel session-player" aria-label="Session playback">
      <div className="row">
        <h2>Review footage</h2>
        <span>
          Frame {index + 1} / {media.frames}
        </span>
      </div>
      <canvas
        ref={canvas}
        width="640"
        height="480"
        role="img"
        aria-label="Original video frame"
        aria-busy={!ready && drawn !== -1}
      />
      {drawn === -1 && <p role="alert">Could not read this frame. Check the original video.</p>}
      <div className="session-track" aria-hidden="true">
        {intervals.map((row) => (
          <span
            key={row.first}
            style={span(row.first, row.last)}
            className={reviewed(row) ? "marked" : "draft"}
          />
        ))}
        {hasRange && <span className="selection" style={span(first, last)} />}
        <i style={{ left: (100 * index) / Math.max(1, end) + "%" }} />
      </div>
      <input
        ref={slider}
        type="range"
        min={1}
        max={media.frames}
        value={index + 1}
        aria-label="Session frame"
        aria-valuetext={`Frame ${index + 1} of ${media.frames}, ${time(elapsed(index))}`}
        aria-keyshortcuts="I O Space"
        onChange={(event) => setCursor({ index: event.currentTarget.valueAsNumber - 1 })}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const key = event.key.toLowerCase();
          if (key === "i" || key === "o" || key === " ") {
            event.preventDefault();
            if (event.repeat) return;
            if (key === " ") toggle();
            else mark(key === "i" ? "first" : "last");
          }
        }}
      />
      <div className="row">
        <span>
          {time(elapsed(index))} / {time(elapsed(media.frames))}
        </span>
        <select
          aria-label="Playback speed"
          value={rate}
          onChange={(e) => {
            setCursor({ index });
            setRate(Number(e.target.value));
          }}
        >
          {[0.25, 0.5, 1].map((speed) => (
            <option value={speed} key={speed}>
              {speed}×
            </option>
          ))}
        </select>
      </div>
      <div className="session-transport">
        <button
          type="button"
          aria-label="Previous frame"
          title="Previous frame"
          disabled={!index}
          onClick={() => setCursor({ index: index - 1 })}
        >
          <Icon name="next" />
        </button>
        <button type="button" onClick={toggle} disabled={!play && (!ready || !end)}>
          {play ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          aria-label="Next frame"
          title="Next frame"
          disabled={index === end}
          onClick={() => setCursor({ index: index + 1 })}
        >
          <Icon name="next" />
        </button>
        <button type="button" disabled={!hasRange} onClick={() => hasRange && start(first, last)}>
          Play selection
        </button>
      </div>
      <div className="session-markers">
        <button type="button" disabled={!ready} onClick={() => mark("first")}>
          Set start <kbd aria-hidden="true">I</kbd>
        </button>
        <button type="button" disabled={!ready} onClick={() => mark("last")}>
          Set end <kbd aria-hidden="true">O</kbd>
        </button>
      </div>
      <p className="tip">
        On the slider, use arrow keys to step, Space to play or pause and I / O to mark both ends.
      </p>
    </section>
  );
}

function AnnotationList({
  media,
  intervals,
  onEdit,
  onDelete,
  busy,
}: {
  media: SessionMedia;
  intervals: readonly Interval[];
  onEdit: (index: number) => void;
  onDelete: (index: number) => void;
  busy: boolean;
}) {
  const [removing, setRemoving] = useState<Interval | null>(null);
  const checked = intervals.filter(reviewed);
  const signs = checked.filter((row) => row.label !== "inactive" && row.label !== "other");
  const negative = checked.reduce(
    (sum, row) =>
      row.label === "inactive" || row.label === "other"
        ? sum + duration(media, row.first, row.last)
        : sum,
    0,
  );
  return (
    <section className="panel session-list" aria-label="Annotated intervals">
      <div className="row">
        <h2>Annotations ({intervals.length})</h2>
        <span>
          {signs.length} reviewed {signs.length === 1 ? "sign" : "signs"} · {time(negative)}{" "}
          reviewed without signs · {intervals.length - checked.length} pending
        </span>
      </div>
      <div className="session-counts">
        {gestures.map((label) => (
          <span key={label}>
            {labelText(label)} <b>{signs.filter((row) => row.label === label).length}</b>
          </span>
        ))}
      </div>
      {!intervals.length ? (
        <p className="tip">Marked intervals will appear here. Unlabeled time stays unknown.</p>
      ) : (
        <ol aria-label="Intervals in recording order">
          {intervals.map((row, i) => {
            const title = labelText(row.label);
            const name = `${title} frames ${row.first + 1} to ${row.last + 1}`;
            return (
              <li key={row.first}>
                <div>
                  <strong>{title}</strong>
                  <span>
                    Frames {row.first + 1}–{row.last + 1} ·{" "}
                    {time(duration(media, row.first, row.last))}
                  </span>
                </div>
                <div>
                  <strong className={reviewed(row) ? "marked" : "draft"}>
                    {row.truncated ? "Cut off" : row.reviewed ? "Reviewed" : "Needs review"}
                  </strong>
                  <span>{row.scenarios.map((tag) => scenarios[tag]).join(", ")}</span>
                </div>
                <div className="session-actions">
                  {!busy && removing === row ? (
                    <>
                      <button type="button" onClick={() => setRemoving(null)}>
                        Keep
                      </button>
                      <button
                        type="button"
                        className="remove"
                        onClick={() => {
                          setRemoving(null);
                          onDelete(i);
                        }}
                      >
                        Confirm delete
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={"Edit " + name}
                        onClick={() => {
                          setRemoving(null);
                          onEdit(i);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="remove"
                        disabled={busy}
                        aria-label={"Delete " + name}
                        onClick={() => setRemoving(row)}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const empty = { first: null, last: null };

export function SessionEditor({
  media,
  intervals,
  onChange,
  onPendingChange,
}: {
  media: SessionMedia;
  intervals: readonly Interval[];
  onChange: (rows: Interval[]) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const player = useRef<PlayerHandle>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [bounds, setBounds] = useState<Selection>(empty);
  const [label, setLabel] = useState<Label | "">("");
  const [tags, setTags] = useState<Scenario[]>([]);
  const [status, setStatus] = useState("draft");
  const [notice, setNotice] = useState("");
  const { first, last } = bounds;
  const pending =
    editing !== null || first !== null || last !== null || !!label || status !== "draft";

  useLayoutEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);

  function edit(i: number | null) {
    const row = i === null ? undefined : intervals[i];
    setEditing(i);
    setLabel(row?.label ?? "");
    setTags(row ? [...row.scenarios] : []);
    setBounds(row ? { first: row.first, last: row.last } : empty);
    setStatus(row?.truncated ? "truncated" : row?.reviewed ? "reviewed" : "draft");
    setNotice("");
    if (row) player.current?.seek(row.first);
  }

  function resetReview() {
    if (status === "reviewed") setStatus("draft");
    setNotice("");
  }

  function toggleTag(tag: Scenario) {
    resetReview();
    if (tags.includes(tag)) setTags(tags.filter((t) => t !== tag));
    else {
      const opposite = tag === "fast" ? "slow" : tag === "slow" ? "fast" : null;
      setTags([...tags.filter((t) => t !== opposite), tag]);
    }
  }

  const row: Interval | null =
    first !== null && last !== null && label
      ? {
          first,
          last,
          label,
          scenarios: tags,
          reviewed: status === "reviewed",
          truncated: status === "truncated",
        }
      : null;
  const others = intervals.filter((_, i) => i !== editing);
  const reason = row && validateInterval(row, others, media.frames);

  function nextStep() {
    if (!pending) return "";
    if (first === null) return "Set the start on the first frame of this interval.";
    if (last === null) return "Set the end on the last frame of this interval.";
    if (!label) return "Choose a sign or activity for this interval.";
    return editing === null
      ? "Add or reset this interval before editing another."
      : "Update this interval or cancel the edit before editing another.";
  }

  function save() {
    if (!row || reason) return;
    onChange([...others, row].sort((a, b) => a.first - b.first));
    edit(null);
    setNotice(
      `${labelText(row.label)} ${editing === null ? "added" : "updated"}. ${row.reviewed ? "Reviewed." : "Pending review."}`,
    );
    player.current?.seek(Math.min(media.frames - 1, row.last + 1));
  }

  return (
    <div className="session-editor">
      <FramePlayer
        ref={player}
        media={media}
        intervals={intervals}
        {...bounds}
        onMark={(edge, index) => {
          resetReview();
          setBounds({ ...bounds, [edge]: index });
        }}
      />
      <section className="panel session-annotation" aria-label="Label interval">
        <div className="row">
          <h2>{editing === null ? "New interval" : "Edit interval"}</h2>
          {first !== null && last !== null && first <= last && (
            <span>{time(duration(media, first, last))}</span>
          )}
        </div>
        <p className="tip">
          Mark the first and last frames of one sign or a period without signing. Both frames count.
        </p>
        <div className="session-markers">
          <button
            type="button"
            disabled={first === null}
            onClick={() => first !== null && player.current?.seek(first)}
          >
            Start · {first === null ? "—" : "Frame " + (first + 1)}
          </button>
          <button
            type="button"
            disabled={last === null}
            onClick={() => last !== null && player.current?.seek(last)}
          >
            End · {last === null ? "—" : "Frame " + (last + 1)}
          </button>
        </div>
        <label>
          Label
          <select
            value={label}
            onChange={(event) => {
              resetReview();
              setLabel(options.find((v) => v === event.target.value) ?? "");
              setTags(tags.filter((tag) => tag === "lost_hands"));
            }}
          >
            <option value="">Choose a sign or activity</option>
            {options.map((value) => (
              <option key={value} value={value}>
                {labelText(value)}
              </option>
            ))}
          </select>
        </label>
        {label && (
          <fieldset>
            <legend>Scenarios (optional)</legend>
            <div>
              {allowedTags(label).map((tag) => (
                <label key={tag}>
                  <input
                    type="checkbox"
                    checked={tags.includes(tag)}
                    onChange={() => toggleTag(tag)}
                  />
                  {scenarios[tag]}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label>
          Review status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setNotice("");
            }}
          >
            <option value="draft">Needs review</option>
            <option value="reviewed">Reviewed</option>
            <option value="truncated">Cut off</option>
          </select>
        </label>
        <p className="tip">
          Choose Reviewed only after checking the label and both boundaries. Edits require a new
          review.
        </p>
        <div className="session-actions">
          <button type="button" className="primary" onClick={save} disabled={!row || !!reason}>
            {editing === null ? "Add interval" : "Update interval"}
          </button>
          <button type="button" onClick={() => edit(null)}>
            {editing === null ? "Reset" : "Cancel edit"}
          </button>
        </div>
        <p role="status" className={reason ? "session-error" : "tip"}>
          {reason || notice || nextStep()}
        </p>
      </section>
      <AnnotationList
        media={media}
        intervals={intervals}
        busy={pending}
        onEdit={edit}
        onDelete={(i) => {
          onChange(intervals.filter((_, index) => index !== i));
          setNotice("Interval deleted.");
        }}
      />
    </div>
  );
}
