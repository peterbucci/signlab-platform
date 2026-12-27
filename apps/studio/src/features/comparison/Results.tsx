import { Skeleton } from "../../app/Skeleton";
import { lazy, Suspense, useState } from "react";
import { LoadBoundary } from "../../app/LoadBoundary";
import { Recall, SeedComparison, Performance, Replay } from "./Metrics";
import {
  limit,
  models,
  panels,
  percent,
  resultsLink,
  selectResults,
  selection,
  study,
  type Model,
  type Selection,
} from "./study";
import "./results.css";

const Curves = lazy(async () => ({ default: (await import("./Curves")).Curves }));
const Confusion = lazy(() => import("./Confusion"));

function StudyNotes() {
  return (
    <details className="study-notes">
      <summary>Why keep Dense + Attention?</summary>
      <div>
        <p>
          Mamba got one more prediction right across 2,082 predictions. It corrected 51 Dense errors
          and introduced 50. It won only seed 42.
        </p>
        <p>
          A replacement needed to gain at least one percentage point on average, win two seeds and
          lose at most two points of recall on any sign. No model met all three conditions. Dense +
          Attention stays fixed for the landmark study. Mamba and CNN + Transformer also advance to
          the later comparison.
        </p>
        <p>
          All 21 runs used the same corrected v2 hand positions and velocities (30 × 126). Training
          used 2,488 clips from 31 signers. Validation used 694 clips from eight other signers for
          both checkpoint selection and comparison. Recording sessions are unknown. Provider test
          clips remained sealed.
        </p>
        <p>
          These are fresh fits. Historical run 459 used Dense + Attention despite its Mamba label.
          This study used a verified selective state space model for Mamba. The live recognizer
          hasn't changed.
        </p>
        <a
          href="https://github.com/peterbucci/signlab-platform/blob/main/docs/research/classifiers-results.md"
          target="_blank"
          rel="noreferrer"
        >
          Read the full study on GitHub ↗
        </a>
      </div>
    </details>
  );
}

function Picker({ selected }: { selected: Selection }) {
  const active = selected.models;
  const [expanded, setExpanded] = useState(false);
  function toggle(model: Model) {
    const next = active.includes(model) ? active.filter((m) => m !== model) : [...active, model];
    selectResults({ ...selected, models: next });
  }
  return (
    <section className="model-picker" aria-label="Choose models">
      <div className="picker-top">
        <h2>Validation accuracy</h2>
        <button
          className="picker-toggle"
          aria-controls="model-options"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Done" : "Edit models"}
        </button>
        <a href="#results" aria-label="Reset comparison">
          Reset
        </a>
      </div>
      {!expanded && (
        <div className="compact-scores">
          {active.map((m) => (
            <div key={m.id}>
              <span>{m.name}</span>
              <b>{percent(m.accuracy)}</b>
            </div>
          ))}
        </div>
      )}
      <div id="model-options" data-open={expanded}>
        <p>Compare up to four models.</p>
        <div className="rank-header" aria-hidden="true">
          <span>Model</span>
          <span>Mean</span>
          <span>± SD</span>
        </div>
        {models.map((m) => {
          const checked = active.includes(m);
          return (
            <label key={m.id} className="model-option" data-active={checked}>
              <input
                type="checkbox"
                aria-label={m.name}
                style={{ accentColor: m.color }}
                checked={checked}
                onChange={() => toggle(m)}
                disabled={checked ? active.length === 1 : active.length >= limit}
              />
              <span>
                {m.name}
                {m.id === study.reference && <small>Reference</small>}
              </span>
              <b>{percent(m.accuracy)}</b>
              <span>{(m.accuracy_sd * 100).toFixed(2)}</span>
            </label>
          );
        })}
        <p role="status">
          {active.length === limit
            ? "Deselect a model to compare another."
            : active.length === 1
              ? "Select a second model to compare."
              : "SD shows variation across three seeds."}
        </p>
      </div>
    </section>
  );
}

function Panel({ selected }: { selected: Selection }) {
  const { view, models, seed } = selected;
  const onSeed = (seed: number) => {
    selectResults({ ...selected, seed });
  };
  switch (view) {
    case "curves":
      return <Curves models={models} seed={seed} onSeed={onSeed} />;
    case "confusion":
      return <Confusion selected={selected} />;
    case "seeds":
      return <SeedComparison models={models} />;
    case "compute":
      return <Performance models={models} />;
    case "replay":
      return <Replay models={models} />;
    case "recall":
      return <Recall models={models} />;
  }
}

export default function Results({ hash }: { hash: string }) {
  const selected = selection(hash);
  return (
    <>
      <div className="study-heading">
        <div>
          <h1>Model results</h1>
          <p>PopSign · Single hand v2 · 694 validation clips · 21 training runs</p>
        </div>
        <StudyNotes />
      </div>
      <div className="comparison">
        <Picker selected={selected} />
        <section className="analysis" aria-label="Comparison">
          <nav aria-label="Result views">
            {Object.entries(panels).map(([view, label]) => (
              <a
                key={view}
                href={resultsLink({ ...selected, view: view as Selection["view"] })}
                aria-current={selected.view === view ? "page" : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="report" tabIndex={0} role="region" aria-label="Research report">
            <LoadBoundary key={selected.view}>
              <Suspense fallback={<Skeleton label={`Loading ${panels[selected.view]}…`} />}>
                <Panel selected={selected} />
              </Suspense>
            </LoadBoundary>
          </div>
        </section>
      </div>
    </>
  );
}
