import { Identifier } from "../../app/Controls";
import { Icon } from "../../app/Icon";
import { state, type Summary } from "../../api/monitor";
import type { FeaturePlan, Preview } from "../plans/contract";

export interface Entry {
  job: Summary;
  parent: string | null;
  digest: string;
  sample: number | null;
  recipe: FeaturePlan;
  processed_id: string | null;
  inherited: boolean;
  available: boolean | null;
  summary: {
    pins: {
      eligible: number[];
      train: number;
      validation: number;
      split: string;
      code: string;
      order: string;
      adapter: string;
    };
    preview: Preview | null;
    output: { version: string; sha256: string; size: number; cache_hit: boolean } | null;
  } | null;
}

export function SampleCounts({
  pins,
  total,
}: {
  pins: NonNullable<Entry["summary"]>["pins"];
  total: number;
}) {
  const excluded = total - pins.eligible.length;
  return (
    <p>
      {pins.train} training · {pins.validation} validation
      {excluded > 0 && " · " + excluded + " excluded"}
    </p>
  );
}

export function PreparationHistory({
  history,
  prior,
  total,
  planName,
  clipName,
}: {
  history: Entry[];
  prior: Entry | undefined;
  total: number;
  planName: (id: string) => string;
  clipName: (ordinal: number) => string;
}) {
  if (!history.length) return null;
  return (
    <details className="prep-history">
      <summary>Preparation history · {history.length}</summary>
      <div className="prep-columns" aria-hidden="true">
        <span>Operation</span>
        <span>Feature plan</span>
        <span>Status</span>
        <span>Submitted</span>
      </div>
      {history.map((entry) => {
        const { job, summary } = entry;
        const build = job.handler === "build";
        return (
          <details className="prep-entry" key={job.job_id}>
            <summary className="prep-columns">
              <span>
                <Icon name="chevronDown" size={15} /> {build ? "Build" : "Preview"}
              </span>
              <span>{planName(entry.digest)}</span>
              <span>{job.status === "succeeded" ? "Completed" : state(job)}</span>
              <time dateTime={job.created_at}>
                {new Date(job.created_at).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </summary>
            <div className="prep-record">
              {!build && entry.sample !== null && <p>{clipName(entry.sample)}</p>}
              {entry === prior && <strong>Last successful build</strong>}
              {entry.inherited && <p>Reused from original experiment</p>}
              {summary?.output && (
                <p>{summary.output.cache_hit ? "Verified cache hit" : "New feature version"}</p>
              )}
              {entry.available === false && <p>Output unavailable</p>}
              {summary && <SampleCounts pins={summary.pins} total={total} />}
              <a href={"#jobs/" + job.job_id}>View job</a>
              {summary?.output ? (
                <FeatureLineage entry={entry} />
              ) : (
                <dl>
                  <div>
                    <dt>Plan SHA-256</dt>
                    <dd>
                      <Identifier>{entry.digest}</Identifier>
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </details>
        );
      })}
    </details>
  );
}

export function FeatureLineage({ entry }: { entry: Entry }) {
  const pins = entry.summary?.pins,
    output = entry.summary?.output;
  if (!pins || !output) return null;
  return (
    <>
      <h3>Feature lineage</h3>
      <dl>
        {Object.entries({
          "Processed version": entry.processed_id,
          "Artifact ID": "processed-" + output.version,
          "Output SHA-256": output.sha256,
          "Output size": output.size.toLocaleString() + " bytes",
          Plan: entry.digest,
          Split: pins.split,
          "Ordered samples": pins.order,
          Implementation: pins.code,
          Projection: pins.adapter,
          Receipt: entry.job.output_id,
        }).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <Identifier>{v}</Identifier>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
