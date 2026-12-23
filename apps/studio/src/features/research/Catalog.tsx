import type { Batch, Kind, Source } from "./records";
import { format } from "./records";

export function Output({ batch, kinds }: { batch: Batch; kinds: Kind[] }) {
  const units = batch.units.filter((u) => kinds.includes(u.stream));
  const missing = units.filter((u) => u.missing_shoulders !== null);
  const frames = missing.reduce((n, u) => n + u.frames, 0);
  return (
    <section className="outputs">
      <div className="row">
        <div>
          <span className="job-eyebrow">Registered outputs</span>
          <h2>
            {format(kinds)} · {units.length} streams
          </h2>
        </div>
        <a href={"#jobs/" + batch.job}>Jobs &amp; lineage ↗</a>
      </div>
      <p>
        {units.filter((u) => u.cached).length} cache hits ·{" "}
        {frames
          ? missing.reduce((n, u) => n + (u.missing_shoulders ?? 0), 0) +
            " of " +
            frames +
            " frames missing shoulder anchors"
          : "Shoulder anchors unmeasured"}
      </p>
      {units.some((u) => !u.detected) && (
        <p className="notice">
          Some streams have no detections. Review coverage before preparing features.
        </p>
      )}
      <small>Receipt · SHA-256</small>
      <code>{batch.receipt}</code>
      <div className="units">
        {units.map((u) => (
          <details key={u.extraction_id}>
            <summary>
              Clip {u.ordinal + 1} · {u.stream} · {u.detected}/{u.frames} frames observed
            </summary>
            <dl>
              {[
                ["Extraction ID", u.extraction_id],
                ["Artifact ID", u.artifact_id],
                ["SHA-256", u.sha256],
                ["Task", u.task ?? "Raw float32 · timing and handedness unknown"],
              ].map(([label, val]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <code>{val}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Coverage({ source: s }: { source: Source }) {
  return (
    <>
      <div className="row">
        <h2>{s.dataset}</h2>
        <span className="tag">{s.route === "video" ? "Video · Hands / Pose" : "Raw · Hands"}</span>
      </div>
      <p>
        {s.origin} · Approved for {s.use} · {s.grouped}/{s.eligible} with signer and session
      </p>
      <div className="counts">
        {[
          ["Eligible", s.eligible],
          ["Excluded", s.excluded],
          ["Duplicates", s.duplicates],
          ["Unmatched", s.unmatched],
        ].map(([k, n]) => (
          <div key={k}>
            <strong>{n}</strong>
            <small>{k}</small>
          </div>
        ))}
      </div>
      {s.excluded > 0 && (
        <small>
          Excluded · {s.missing_files} unavailable files, {s.excluded - s.missing_files} videos
          without confirmed groups
        </small>
      )}
      <div className="actions">
        {Object.entries(s.classes).map(([label, n]) => (
          <span className="tag" key={label}>
            {label} · {n}
          </span>
        ))}
      </div>
      <p>
        {s.origin === "synthetic"
          ? "Generated fixtures. Labels exercise the workflow only."
          : "For authorized development only."}{" "}
        Independent evaluation excluded.
        {s.train ? " Development use approved with a reviewed split." : " Extraction only."}
      </p>
      <details>
        <summary>Provenance &amp; permissions</summary>
        <dl>
          {Object.entries({
            "Dataset ID": s.dataset_id,
            "Version ID": s.id,
            "Manifest SHA-256": s.digest,
            "Approval digest": s.permission,
            "Permitted use": s.use,
          }).map(
            ([k, v]) =>
              v && (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <code>{v}</code>
                  </dd>
                </div>
              ),
          )}
        </dl>
      </details>
    </>
  );
}

export function Catalog({
  start,
  sources,
  register,
  busy,
}: {
  start: (s: Source) => void;
  sources: Source[];
  register: (s: Source) => void;
  busy: boolean;
}) {
  const waiting = sources.filter((s) => !s.id),
    available = sources.filter((s) => s.id);
  return (
    <>
      <div className="between heading">
        <div>
          <span className="eyebrow">Workspace resources</span>
          <h1>Datasets</h1>
          <p className="lead">
            Register a raw version once. Reuse its verified streams across experiments.
          </p>
        </div>
        <a className="btn" href="#experiments">
          Back to experiments →
        </a>
      </div>{" "}
      <h2 className="registryCount">Registered versions · {available.length}</h2>
      <div className="source-grid pair">
        {available.map((s) => (
          <section className="box dataCard" key={s.id}>
            <div className="between">
              <span className="eyebrow">DS-{s.id?.slice(0, 8)}</span>
              <span className="pill good">Registered</span>
            </div>
            <Coverage source={s} />
            <details>
              <summary>
                Derived outputs · {s.batches.length} batches · {s.features.length} feature sets
              </summary>
              {s.features.map((f) => (
                <p key={f}>
                  <code>{f}</code>
                </p>
              ))}
              {s.batches.map((b) => (
                <Output key={b.job} batch={b} kinds={b.streams} />
              ))}
            </details>
            <button className="btn primary space" onClick={() => start(s)}>
              New experiment with dataset →
            </button>
          </section>
        ))}
      </div>
      <section className="box">
        <h2>Source review · {waiting.length} ready</h2>
        <p>
          For the generated experiment, run <code>python tools/studio.py prepare-fixtures</code>.
          Use <code>python tools/studio.py intake</code> only for an authorized inbox. Refresh this
          page to see the dry run.
        </p>
      </section>
      <div className="source-grid pair">
        {waiting.map((s) => (
          <section key={s.digest}>
            <span className="job-eyebrow">Dry run</span>
            <Coverage source={s} />
            <button className="primary" disabled={busy} onClick={() => register(s)}>
              Register {s.route} version
            </button>
          </section>
        ))}
      </div>
    </>
  );
}
