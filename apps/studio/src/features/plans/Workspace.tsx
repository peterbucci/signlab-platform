import { useState } from "react";
import { baseline, digest, presets, problem, type FeaturePlan } from "./contract";
import { Editor } from "./Editor";
import { Output } from "./Output";
import { read, write, type Version } from "./history";

const titles: Record<string, string> = {
  v1: "Live desktop v1",
  A: "Corrected desktop v2",
  "A-image": "Image wrist motion",
  "A-body": "Shoulder-relative wrist",
  "A-arms": "Wrist and arms",
  B: "Both hands",
  C: "Hands, wrists and arms",
  D: "Hands, arms and face offsets",
};

function initialize() {
  try {
    return { versions: read(), error: "" };
  } catch {
    return { versions: [], error: "Local history is unavailable. You can still export a plan." };
  }
}

export function Workspace() {
  const [{ versions, error }, setHistory] = useState(initialize);
  const [source, setSource] = useState("A");
  const [name, setName] = useState("A");
  const [plan, setPlan] = useState<FeaturePlan>(baseline);
  const issue = problem(plan);
  const index = source === "" ? -1 : Number(source);
  const saved = versions[index];
  const original = saved ?? presets.find((p) => p.name === source);
  const unsaved = original?.name !== name || JSON.stringify(original.plan) !== JSON.stringify(plan);

  function choose(value: string) {
    if (unsaved && !window.confirm("Discard unsaved edits and open another plan?")) return;
    const selected = versions[Number(value)] ?? presets.find((p) => p.name === value);
    if (!selected) return;
    setSource(value);
    setName(selected.name);
    setPlan(selected.plan);
  }
  function persist(next: readonly Version[]) {
    try {
      write(versions, next);
      setHistory({ versions: next, error: "" });
      return true;
    } catch {
      setHistory({
        versions,
        error: "Save failed. Export your plan and reload to check local history.",
      });
      return false;
    }
  }

  function save() {
    const snapshot = { name: name.trim(), plan, hash: digest(plan), archived: false };
    if (persist([...versions, snapshot])) {
      setSource(String(versions.length));
      setName(snapshot.name);
    }
  }
  return (
    <>
      <header>
        <div>
          <b>SignLab</b> Studio
        </div>
        <span>Local workspace</span>
      </header>
      <main>
        <h1>Feature plans</h1>
        <p>Build an ordered set of landmark features. Saved versions stay in this browser.</p>
        <section className="toolbar">
          <label>
            Open preset or version
            <select value={source} onChange={(e) => choose(e.target.value)}>
              {source === "" && (
                <option value="" disabled>
                  Unsaved copy
                </option>
              )}
              <optgroup label="Presets">
                {presets.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                    {titles[p.name] && " · " + titles[p.name]}
                  </option>
                ))}
              </optgroup>
              {[false, true].map((archived) => (
                <optgroup key={String(archived)} label={archived ? "Archived" : "Saved versions"}>
                  {versions.map(
                    (v, i) =>
                      v.archived === archived && (
                        <option key={i} value={i}>
                          {v.name} · v{i + 1}
                        </option>
                      ),
                  )}
                </optgroup>
              ))}
            </select>
          </label>
          <label>
            Plan name {unsaved && "· Unsaved"}
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="actions">
            <button
              onClick={() => {
                setName(name.slice(0, 75) + " copy");
                setSource("");
              }}
            >
              Clone
            </button>
            {saved && (
              <button
                onClick={() =>
                  persist(
                    versions.map((v, i) => (i === index ? { ...v, archived: !v.archived } : v)),
                  )
                }
              >
                {saved.archived ? "Restore" : "Archive"}
              </button>
            )}
            <button
              className="primary"
              disabled={!!issue || !name.trim() || !!error}
              onClick={save}
            >
              Save version
            </button>
          </div>
        </section>
        {error && <p role="alert">{error}</p>}
        <div className="columns">
          <div>
            <Editor plan={plan} edit={setPlan} />
          </div>
          <aside aria-label="Inspection">
            {issue ? (
              <section role="alert">{issue}</section>
            ) : (
              <Output key={digest(plan)} plan={plan} />
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
