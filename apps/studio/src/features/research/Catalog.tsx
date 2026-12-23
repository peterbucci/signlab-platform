import { BrowserList, Identifier } from "../../app/Controls";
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
        <a href={"#jobs/" + batch.job}>Jobs &amp; lineage →</a>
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
      <div className="coverage-strip" aria-label="Landmark detection coverage">
        {units.map((u) => (
          <label key={u.extraction_id}>
            Clip {u.ordinal + 1} · {u.stream}
            <meter min={0} max={u.frames || 1} value={u.detected} />
            <small>
              {u.detected} / {u.frames} frames
            </small>
          </label>
        ))}
      </div>
      <p>Frame coverage only. Coordinate previews are unavailable for these stored streams.</p>
      <details>
        <summary>Receipt · SHA-256</summary>
        <Identifier>{batch.receipt}</Identifier>
      </details>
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
                    <Identifier>{val}</Identifier>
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
                    <Identifier>{v}</Identifier>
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
  const available = sources.filter((s) => s.id);
  const waiting = sources.filter((s) => !s.id);
  return (
    <>
      <div className="between">
        <h2 className="registryCount">Registered versions · {available.length}</h2>
        <span>Source review · {waiting.length} ready</span>
      </div>
      <p>
        Review the permitted use before registering a source. New inbox imports require the separate
        intake tools.
      </p>
      <BrowserList
        label="datasets"
        rows={[...available, ...waiting].map((s) => ({
          key: s.digest,
          title: s.dataset,
          subtitle:
            (s.route === "video" ? "Video" : "Raw hands") +
            " · " +
            s.eligible +
            " eligible · " +
            (s.train ? "Development" : "Extraction only"),
          meta: (s.id ? "Registered" : "Awaiting review") + " · " + (s.id ?? s.digest).slice(0, 8),
          detail: () => (
            <>
              <Coverage source={s} />
              {s.id ? (
                <>
                  <button className="primary" onClick={() => start(s)}>
                    New experiment with dataset →
                  </button>
                  <details>
                    <summary>
                      Derived outputs · {s.batches.length} batches · {s.features.length} feature
                      sets
                    </summary>
                    {s.features.map((f) => (
                      <p key={f}>
                        <Identifier>{f}</Identifier>
                      </p>
                    ))}
                    {s.batches.map((b) => (
                      <Output key={b.job} batch={b} kinds={b.streams} />
                    ))}
                  </details>
                </>
              ) : (
                <button className="primary" disabled={busy} onClick={() => register(s)}>
                  Register {s.route} version
                </button>
              )}
            </>
          ),
        }))}
      />
    </>
  );
}
