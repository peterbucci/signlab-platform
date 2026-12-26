import { Identifier } from "../../app/Controls";
import { StageHeading } from "./Workflow";
import { format, type Source, type Study } from "./records";
import { progress, routeFor } from "./progress";

export function RevisionHistory({
  item,
  revisions,
  sources,
}: {
  item: Study;
  revisions: Study[];
  sources: Source[];
}) {
  const history = revisions
    .filter((revision) => revision.experiment_id === item.experiment_id)
    .sort((a, b) => b.revision - a.revision);
  return (
    <>
      <StageHeading item={item} index={0} title="Revision history">
        <a className="btn" href={routeFor(item, 0)}>
          Back to dataset
        </a>
      </StageHeading>
      <section className="box stack">
        {item.draft && (
          <p>
            The current draft is editable. It will be frozen when extraction starts or verified
            streams are reused.
          </p>
        )}
        {!history.length && <p>No frozen revisions yet.</p>}
        {history.map((revision) => {
          const dataset = sources.find((source) => source.id && source.id === revision.version_id);
          const job = revision.reuse_job ?? revision.job?.id;
          return (
            <details key={revision.id}>
              <summary>
                Revision {revision.revision}
                {revision.id === item.id ? " (current)" : ""} · {dataset?.dataset ?? "No dataset"} ·{" "}
                {progress(revision).done} of 7 stages complete
              </summary>
              <dl>
                <dt>Name when frozen</dt>
                <dd>{revision.name}</dd>
                <dt>Revision ID</dt>
                <dd>
                  <Identifier>{revision.id}</Identifier>
                </dd>
                {revision.version_id && (
                  <>
                    <dt>Dataset version</dt>
                    <dd>
                      <Identifier>{revision.version_id}</Identifier>
                    </dd>
                  </>
                )}
                <dt>Landmark streams</dt>
                <dd>{format(revision.streams) || "None"}</dd>
              </dl>
              <div className="vrow">
                {job && <a href={"#jobs/" + job}>Extraction job</a>}
                {revision.trained && <a href="#library">Model registry</a>}
                {revision.evaluated && <a href="#compare">Compare reports</a>}
              </div>
            </details>
          );
        })}
      </section>
    </>
  );
}
