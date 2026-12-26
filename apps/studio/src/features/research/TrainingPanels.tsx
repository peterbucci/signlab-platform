import type { ReactNode } from "react";
import { Identifier } from "../../app/Controls";
import { Icon } from "../../app/Icon";
import { routeFor } from "./progress";
import type { Study } from "./records";
import type { Binding, Options, Version, Workspace, verifiedInput } from "./models";

export function TrainingData({
  data,
  item,
  dataset,
  selected,
  current,
  showProcessedId,
  children,
}: {
  item: Study;
  dataset?: string;
  showProcessedId?: boolean;
  children?: ReactNode;
  data: Workspace;
  selected?: Version;
  current: ReturnType<typeof verifiedInput>;
}) {
  if (!current)
    return (
      <section>
        <h2>Training data</h2>
        <p role="alert" className="notice">
          <strong>Incompatible input. </strong>
          {data.problem ?? "Check the feature order, mask and vocabulary in Prepare."}
        </p>
        {selected && (
          <p>
            Version {selected.ordinal} is read-only. You can reuse its settings once you build a
            compatible dataset. Your saved configurations and results stay unchanged.
          </p>
        )}
        <div className="actions">
          <a href={routeFor(item, 2)}>Review Prepare →</a>
        </div>
      </section>
    );
  const b = current.binding;
  return (
    <section className="training-data" aria-labelledby="training-data-title">
      <h2 id="training-data-title">Training data</h2>
      <div className="training-dataset">
        <strong>{dataset || "Dataset name unavailable"}</strong>
        <span role="img" aria-label="Prepared data verified" title="Prepared data verified">
          <Icon name="check" size={16} />
        </span>
      </div>
      <div className="counts">
        <div>
          <strong>{data.train}</strong>
          <small>Training examples</small>
        </div>
        <div>
          <strong>{data.validation}</strong>
          <small>Validation examples</small>
        </div>
        <div>
          <strong>{b.label_order.length}</strong>
          <small>Signs</small>
        </div>
      </div>
      <dl>
        <div>
          <dt>Features</dt>
          <dd>Single hand · Position and velocity</dd>
        </div>
        <div>
          <dt>Signs</dt>
          <dd>
            {b.label_order.map((sign) => sign.charAt(0).toUpperCase() + sign.slice(1)).join(" · ")}
          </dd>
        </div>
      </dl>
      {children}
      <details>
        <summary>Technical details</summary>
        <dl>
          <div>
            <dt>Preprocessing</dt>
            <dd>Plan A · Corrected v2</dd>
          </div>
          <div>
            <dt>Input shape</dt>
            <dd>
              {b.features.shape[0]} time steps × {b.features.shape[1]} features
            </dd>
          </div>
          <div>
            <dt>Missing data</dt>
            <dd>All prepared time steps must be complete. No mask is used.</dd>
          </div>
          <div>
            <dt>Normalization</dt>
            <dd>Each clip is normalized independently. Positions are centered on the wrist.</dd>
          </div>
          {showProcessedId && (
            <div className="processed-id" data-full-id={b.processed_id}>
              <dt>Processed dataset ID</dt>
              <dd>
                <Identifier>{b.processed_id}</Identifier>
              </dd>
            </div>
          )}
        </dl>
        <details>
          <summary>Feature order · {b.features.channels.length} channels</summary>
          <p>63 position values followed by 63 velocities at each time step.</p>
          <div className="model-order" role="region" aria-label="Ordered channels" tabIndex={0}>
            <ol>
              {b.features.channels.map((c) => (
                <li key={c}>
                  <code>{c}</code>
                </li>
              ))}
            </ol>
          </div>
        </details>
      </details>
    </section>
  );
}

export function InputLineage({ binding: b, job }: { binding: Binding; job: string }) {
  return (
    <details>
      <summary>Input lineage</summary>
      <p>
        Grouped split checked against the authorized development clips. Primary hand by{" "}
        {b.features.primary} track. Gap limit {b.features.max_gap_us / 1000} ms · age limit{" "}
        {b.features.max_age_us / 1000} ms.
      </p>
      <dl>
        {Object.entries({
          "Prepare job": job,
          "Processed ID": b.processed_id,
          "Managed version": b.dataset_version,
          "Output SHA-256": b.output_sha256,
          Plan: b.features.plan_sha256,
          "Source streams": b.sources,
          Split: b.split,
          "Sample order": b.order,
          "Eligible set": b.eligible_sha256,
          Implementation: b.code,
          Adapter: b.adapter,
        }).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Identifier>{value}</Identifier>
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function TrainingDetails({
  training,
  children,
}: {
  training: Options["training"];
  children: ReactNode;
}) {
  return (
    <details className="training-details">
      <summary>{children}</summary>
      <dl>
        <div>
          <dt>Optimizer</dt>
          <dd>{training.optimizer === "adam" ? "Adam" : training.optimizer}</dd>
          <dd>Updates the model’s weights as it learns from each batch.</dd>
        </div>
        <div>
          <dt>Learning rate</dt>
          <dd>{training.learning_rate}</dd>
          <dd>Controls the size of each weight update.</dd>
        </div>
        <div>
          <dt>Batch size</dt>
          <dd>{training.batch_size} clips</dd>
          <dd>Maximum number of training clips used for one update.</dd>
        </div>
        <div>
          <dt>Early stopping</dt>
          <dd>{training.patience} epochs</dd>
          <dd>
            If validation accuracy stops improving for {training.patience} epochs, training ends and
            Studio keeps the model with the highest validation accuracy.
          </dd>
        </div>
        <div>
          <dt>CPU threads</dt>
          <dd>{training.threads}</dd>
          <dd>Limits how many CPU threads training can use at once.</dd>
        </div>
      </dl>
    </details>
  );
}
