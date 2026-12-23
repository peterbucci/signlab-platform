import {
  binding,
  describe,
  digest,
  requiresMask,
  type FeaturePlan,
  type Preview,
} from "./contract";
import { useState } from "react";
import { verifyPreview } from "./preview";

export function Output({
  plan,
  managed,
  previewOnly,
}: {
  plan: FeaturePlan;
  previewOnly?: boolean;
  managed?: Preview | null;
}) {
  const [uploaded, setPreview] = useState<Preview | string>();
  const preview = managed === undefined ? uploaded : managed;
  const layout = describe(plan);
  const hash = digest(plan);

  async function load(file: File) {
    try {
      if (file.size > 1024 * 1024) throw Error("Preview too large");
      setPreview(verifyPreview(plan, JSON.parse(await file.text())));
    } catch {
      setPreview("Check the preview format, counts and plan fingerprint.");
    }
  }

  return (
    <>
      {!previewOnly && (
        <section>
          <h2>Model input</h2>
          <div className="shape">{layout.shape.join(" × ")}</div>
          <p>Frames × ordered channels</p>
          <dl>
            <dt>Required streams</dt>
            <dd>{layout.streams.join(" + ")}</dd>
            <dt>Validity mask</dt>
            <dd>
              {requiresMask(plan)
                ? "Required · missing values stay masked"
                : "Dense positions and velocities"}
            </dd>
            <dt>Time alignment</dt>
            <dd>30 samples along the primary hand track</dd>
            <dt>Model compatibility</dt>
            <dd>{binding(plan)}</dd>
            <dt>Plan SHA-256</dt>
            <dd>
              <code>{hash}</code>
            </dd>
          </dl>
          <details>
            <summary>Compatibility rules</summary>
            <p>
              Load raw, unmirrored landmarks. Match the plan hash, channel order, shape and mask
              requirements before using a model. A raw pair of hands also has 126 coordinates per
              frame. It cannot replace desktop positions and velocities. A 64-frame model needs a
              different clock.
            </p>
          </details>
          <details>
            <summary>View {layout.channels.length} channels</summary>
            <ol tabIndex={0}>
              {layout.channels.map((name, i) => (
                <li key={i}>
                  <code>{name}</code>
                </li>
              ))}
            </ol>
          </details>
          <a
            className="button"
            download={"plan-" + hash.slice(0, 12) + ".json"}
            href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(plan))}
          >
            Export plan JSON
          </a>
        </section>
      )}
      {(managed === undefined || managed) && (
        <section>
          {!previewOnly && <h2>Worker preview</h2>}
          {managed === undefined && (
            <>
              <p>
                Run the exported plan locally with the worker. Open its preview JSON to inspect a
                clip.
              </p>
              <label>
                Preview file
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void load(file);
                  }}
                />
              </label>
            </>
          )}
          {typeof preview === "string" ? (
            <p role="alert">{preview}</p>
          ) : (
            preview && (
              <>
                {!previewOnly && (
                  <>
                    <p role="status">
                      {preview.excluded ? "Clip excluded" : "Clip included"} · {preview.valid} /{" "}
                      {preview.total} valid values
                    </p>
                    <p>Estimated cache size · {preview.estimated_bytes.toLocaleString()} bytes</p>
                  </>
                )}
                <table>
                  <caption>Processing stages</caption>
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th>Shape</th>
                      <th>Valid / total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.stages.map((s, i) => (
                      <tr key={i}>
                        <td>{s.name}</td>
                        <td>{s.shape.join(" × ")}</td>
                        <td>
                          {s.valid} / {s.total}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )
          )}
        </section>
      )}
    </>
  );
}
