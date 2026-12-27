import {
  baseline,
  describe,
  digest,
  requiresMask,
  type FeaturePlan,
  type Preview,
} from "./contract";
import { useId, useState } from "react";
import { Icon } from "../../app/Icon";
import { breakdown } from "./breakdown";
import "./output.css";
import { verifyPreview } from "./preview";

function Info({ label, children }: { label: string; children: string }) {
  const id = useId();
  const [open, show] = useState(false);
  return (
    <span onPointerEnter={() => show(true)} onPointerLeave={() => show(false)}>
      <button
        className="plan-hint"
        type="button"
        aria-label={label}
        aria-describedby={id}
        onFocus={() => show(true)}
        onClick={() => show(true)}
        onBlur={() => show(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            show(false);
          }
        }}
      >
        <Icon name="info" size={16} />
      </button>
      <span role="tooltip" className="input-help" id={id} hidden={!open}>
        {children}
      </span>
    </span>
  );
}

export function Output({ plan, managed = false }: { plan: FeaturePlan; managed?: boolean }) {
  const [preview, setPreview] = useState<Preview | string>();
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

  const supported = hash === digest(baseline);
  const masked = requiresMask(plan);
  const details = (
    <div className="input-details">
      <h3>Input requirements</h3>
      <dl>
        <div>
          <dt>Required landmarks</dt>
          <dd>{layout.streams.includes("pose") ? "Hands and body pose" : "Hands"}</dd>
        </div>
        <div>
          <dt>Missing landmarks</dt>
          <dd>
            <span>{masked ? "Tracked with a validity mask" : "Complete input required"}</span>
            <Info label="About missing landmarks">
              {masked
                ? "A mask marks which values are available at each time step. A missing hand stays distinct from a hand at coordinate zero."
                : "Every feature must have a valid value at each time step. This plan does not use a validity mask."}
            </Info>
          </dd>
        </div>
        <div>
          <dt>Time steps</dt>
          <dd>
            <span>{layout.shape[0]} per sign example</span>
            <Info label="About time steps">
              {"Each clip is resampled to " +
                layout.shape[0] +
                " time steps along the primary hand’s movement. All features follow that same timeline."}
            </Info>
          </dd>
        </div>
      </dl>
      <details className="feature-breakdown">
        <summary>Feature breakdown</summary>
        <table aria-label="Features per time step">
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Channels</th>
            </tr>
          </thead>
          <tbody>
            {breakdown(plan).map(({ name, detail, count }, index) => (
              <tr key={index}>
                <th scope="row">
                  {name}
                  <small>{detail}</small>
                </th>
                <td>{count}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total per time step</th>
              <td>{layout.channels.length}</td>
            </tr>
          </tfoot>
        </table>
      </details>
      <details className="input-technical">
        <summary>Technical details</summary>
        <dl>
          <dt>Plan SHA-256</dt>
          <dd>
            <code>{hash}</code>
          </dd>
        </dl>
        <details>
          <summary>Channel order ({layout.channels.length})</summary>
          <ol tabIndex={0} aria-label="Ordered channel names">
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
      </details>
    </div>
  );

  return (
    <>
      <section className={!managed ? "plan-output" : "plan-output prepare-input"}>
        {!managed ? (
          <>
            <h2>Model input</h2>
            <div className="shape">{layout.shape.join(" × ")}</div>
            <p>Time steps × features per step</p>
          </>
        ) : (
          <>
            <h2>Expected model input</h2>
            <div className="prepare-dimensions">
              <div>
                <strong>{layout.shape[0]}</strong>Time steps
              </div>
              <span aria-hidden="true">×</span>
              <div>
                <strong>{layout.shape[1]}</strong>Features per step
              </div>
            </div>
          </>
        )}
        <div className="training-support">
          <span>Training compatibility</span>
          <span className={supported ? "supported" : "unsupported"}>
            <span>{supported ? "Supported" : "Currently unsupported"}</span>
            <Info label="About training compatibility">
              {supported
                ? "Studio can train with Plan A. The dataset still needs an approved training split and usable landmarks."
                : "Studio currently trains only with Plan A · Corrected desktop v2. This plan uses different settings or features, even if the input dimensions match."}
            </Info>
          </span>
        </div>
        {!managed ? (
          details
        ) : (
          <details>
            <summary>Plan details</summary>
            {details}
          </details>
        )}
      </section>
      {!managed && (
        <section>
          <h2>Worker preview</h2>
          <p>
            Run the exported plan locally with the worker. Open its preview JSON to inspect a clip.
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
          {typeof preview === "string" ? (
            <p role="alert">{preview}</p>
          ) : (
            preview && (
              <>
                <p role="status">
                  {preview.excluded ? "Clip excluded" : "Clip included"} · {preview.valid} /{" "}
                  {preview.total} valid values
                </p>
                <p>Estimated cache size · {preview.estimated_bytes.toLocaleString()} bytes</p>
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
