import { useRef, useState } from "react";
import { Identifier } from "../../app/Controls";
import { Icon } from "../../app/Icon";
import { families, type Version } from "./models";

export function ConfigurationLineage({ version, draft }: { version: Version; draft: boolean }) {
  return (
    <details>
      <summary>
        Model configuration · {draft ? "Based on version" : "Version"} {version.ordinal}
      </summary>
      <dl>
        {Object.entries({
          "Configuration ID": version.id,
          "SHA-256": version.sha256,
          "Prepare job": version.job,
          "Processed dataset ID": version.processed_id,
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

export function ModelConfigurations({
  versions,
  active,
  ready,
  edited,
  busy,
  open,
  fresh,
}: {
  versions: Version[];
  active?: Version;
  ready: boolean;
  edited: boolean;
  fresh: boolean;
  busy: boolean;
  open: (version?: Version) => void;
}) {
  const confirm = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Version>();
  const choose = (version?: Version) => {
    if (!edited) return open(version);
    setTarget(version);
    confirm.current?.showModal();
  };
  return (
    <section className="model-configurations" aria-labelledby="configurations-title">
      <div className="row">
        <h2 id="configurations-title">Model configurations</h2>
        <button className="quiet" disabled={busy || !ready || fresh} onClick={() => choose()}>
          <Icon name="plus" size={16} /> New configuration
        </button>
      </div>
      {versions.length === 0 ? (
        <p>Choose an architecture and training settings, then save your first configuration.</p>
      ) : (
        <ul className="model-choices">
          {versions.map((v) => {
            const { architecture, training } = v.options;
            const selected = active === v;
            const name = families[architecture.id][0];
            return (
              <li
                className="model-entry"
                key={v.ordinal}
                aria-current={selected ? "true" : undefined}
              >
                <div>
                  <strong>{name}</strong> <span>· v{v.ordinal}</span>
                  <small>
                    {training.seeds.length === 1 ? "Seed" : "Seeds"} {training.seeds.join(", ")} ·{" "}
                    {training.epochs} {training.epochs === 1 ? "epoch" : "epochs"}
                  </small>
                  {v.inherited && <small>Inherited</small>}
                </div>
                {selected ? (
                  <span className="model-selection">
                    <Icon name="check" size={16} /> Selected
                  </span>
                ) : (
                  <button
                    disabled={busy}
                    aria-label={"Select " + name + " version " + v.ordinal}
                    onClick={() => choose(v)}
                  >
                    Select
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <dialog ref={confirm} aria-labelledby="discard-model-title">
        <form className="stack" method="dialog">
          <h2 id="discard-model-title">Discard unsaved changes?</h2>
          <p>
            {target ? "Selecting version " + target.ordinal : "Starting a new configuration"} will
            replace your unsaved settings.
          </p>
          <div className="actions">
            <button>Keep editing</button>
            <button
              className="danger"
              type="button"
              onClick={() => {
                confirm.current?.close();
                open(target);
              }}
            >
              Discard changes
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
