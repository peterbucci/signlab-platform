import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Icon } from "../../app/Icon";
import { Identifier } from "../../app/Controls";
import { progress, routeFor } from "./progress";
import { steps, type Study } from "./records";

type Action = "rename" | "duplicate" | "lineage";
type Operations = {
  busy: boolean;
  error: string;
  valid: (name: string) => boolean;
  rename: (name: string, close: () => void) => void;
  duplicate: (name: string, id: string, close: () => void) => void;
};

const Actions = createContext<Operations | null>(null);

export function ExperimentActionProvider({
  operations,
  children,
}: {
  operations: Operations;
  children: ReactNode;
}) {
  return <Actions.Provider value={operations}>{children}</Actions.Provider>;
}

type Props = { item: Study; dirty?: boolean; lineage?: ReactNode };

export function ExperimentActions(props: Props) {
  const operations = useContext(Actions);
  return operations && <Menu {...props} {...operations} />;
}

function Menu({ item, busy, dirty, error, valid, rename, duplicate, lineage }: Props & Operations) {
  const [action, choose] = useState<Action>();
  const [expanded, setExpanded] = useState(false);
  const [name, edit] = useState("");
  const [id, identify] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!expanded) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setExpanded(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExpanded(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  const open = (next: Action) => {
    setExpanded(false);
    if (next !== "lineage") {
      edit(next === "rename" ? item.name : item.name.slice(0, 50) + " copy");
      identify(crypto.randomUUID());
    }
    choose(next);
  };
  useEffect(() => {
    if (action) dialog.current?.showModal();
  }, [action]);
  const close = () => {
    dialog.current?.close();
    choose(undefined);
    trigger.current?.focus();
  };

  return (
    <>
      <div className="experiment-actions" ref={menu}>
        <button
          type="button"
          className="experiment-trigger"
          ref={trigger}
          aria-label="Experiment actions"
          title="Experiment actions"
          aria-expanded={expanded}
          aria-controls={expanded ? menuId : undefined}
          onClick={() => setExpanded((value) => !value)}
        >
          <Icon name="more" size={22} />
        </button>
        {expanded && (
          <div className="experiment-menu" id={menuId}>
            <button disabled={busy || item.draft === undefined} onClick={() => open("rename")}>
              <Icon name="edit" size={16} /> Rename
            </button>
            <button
              disabled={busy || dirty || item.draft === undefined}
              onClick={() => open("duplicate")}
            >
              <Icon name="copy" size={16} /> Duplicate
            </button>
            {dirty && <small>Save changes before duplicating.</small>}
            <div className="experiment-menu-divider" />
            <button onClick={() => open("lineage")}>
              <Icon name="branch" size={16} /> Data lineage
            </button>
          </div>
        )}
      </div>
      {action && (
        <dialog
          ref={dialog}
          className={action === "lineage" ? "lineage-dialog" : undefined}
          aria-labelledby="experiment-action-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy || action === "lineage") close();
          }}
        >
          {action === "lineage" ? (
            <div className="stack">
              <div className="between">
                <h2 id="experiment-action-title">Data lineage</h2>
                <button type="button" className="solo" aria-label="Close" onClick={close}>
                  <Icon name="close" />
                </button>
              </div>
              <LineageDetails item={item} onNavigate={close} />
              {lineage}
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                if (!valid(name) || busy) return;
                if (action === "rename") rename(name, close);
                else duplicate(name, id, close);
              }}
            >
              <div className="between">
                <h2 id="experiment-action-title">
                  {action === "rename" ? "Rename experiment" : "Duplicate experiment"}
                </h2>
                <button
                  type="button"
                  className="solo"
                  disabled={busy}
                  aria-label="Close"
                  onClick={close}
                >
                  <Icon name="close" />
                </button>
              </div>
              <label>
                Experiment name
                <input
                  value={name}
                  maxLength={56}
                  required
                  onChange={(event) => edit(event.target.value)}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <div className="vrow experiment-dialog-actions">
                <button type="button" disabled={busy} onClick={close}>
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={busy || !valid(name) || (action === "rename" && name === item.name)}
                >
                  {action === "rename" ? "Save name" : "Create copy"}
                </button>
              </div>
            </form>
          )}
        </dialog>
      )}
    </>
  );
}

function LineageDetails({ item, onNavigate }: { item: Study; onNavigate: () => void }) {
  const job = item.reuse_job ?? item.job?.id;
  return (
    <>
      <dl>
        {Object.entries({
          Experiment: item.experiment_id,
          [item.draft ? "Draft ID" : "Revision " + item.revision]: item.id,
          "Copied from": item.copied_from,
          "Dataset version": item.version_id,
          "Extraction job": job,
        }).map(
          ([key, value]) =>
            value && (
              <div key={key}>
                <dt>{key}</dt>
                <dd>
                  <Identifier>{value}</Identifier>
                </dd>
              </div>
            ),
        )}
      </dl>
      <div className="vrow">
        <a href={"#experiments/" + item.experiment_id + "/history"} onClick={onNavigate}>
          Revision history
        </a>
        {job && (
          <a href={"#jobs/" + job} onClick={onNavigate}>
            Extraction history
          </a>
        )}
        {steps.slice(2, progress(item).done).map((name, i) => (
          <a key={name} href={routeFor(item, i + 2)} onClick={onNavigate}>
            {name}
          </a>
        ))}
      </div>
    </>
  );
}
