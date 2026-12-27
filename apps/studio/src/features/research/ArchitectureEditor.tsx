import { Icon } from "../../app/Icon";
import {
  bounds,
  families,
  ids,
  parameters,
  preset,
  same,
  type Architecture,
  type Binding,
  type Family,
} from "./models";

const fields = {
  width: ["Width", "Values used to represent each time step."],
  depth: ["Depth", "Number of layers or blocks stacked in sequence."],
  heads: ["Attention heads", "Each head looks for a different pattern across frames."],
  ff_width: ["Feed-forward width", "Hidden units that refine each frame after attention."],
  dropout: ["Dropout", "Fraction of values randomly set to zero during training."],
  state_size: ["State size", "Values each channel keeps in memory between frames."],
  expansion: ["Expansion", "Multiplier for the width inside each block."],
  kernel_size: ["Kernel size", "Consecutive time steps examined together."],
  dt_rank: ["Time-step rank", "Values used to control how quickly memory updates."],
} as const;

type Field = keyof typeof fields;
type Settings = { id: Family } & Partial<Record<Field, number>>;
type Group = { title: string; keys: Field[] };
const size: Group = { title: "Model size", keys: ["width", "depth"] };
const regularization: Group = { title: "Regularization", keys: ["dropout"] };
const encoder: Group[] = [
  size,
  { title: "Attention and processing", keys: ["heads", "ff_width"] },
  regularization,
];

const groups: Record<Family, Group[]> = {
  "dense-459-v1": [],
  "tcn-439-v1": [],
  "lstm-417-v1": [],
  "gru-v1": [size, regularization],
  "transformer-v1": encoder,
  "cnn-transformer-v1": encoder,
  "mamba-v1": [
    size,
    { title: "Memory", keys: ["state_size", "dt_rank"] },
    { title: "Local processing", keys: ["expansion", "kernel_size"] },
  ],
};

type Props = {
  arch: Architecture;
  change: (value: Architecture) => void;
  inspecting: boolean;
  busy: boolean;
  editing: boolean;
};

export function ArchitectureOverview({
  arch,
  change,
  input,
  problem,
  status,
  busy,
  inspecting,
  editing,
  toggle,
}: Props & {
  input: Binding | null;
  problem: string | null;
  status?: string;
  toggle: () => void;
}) {
  const custom = !same(arch, preset(arch.id));
  return (
    <div className="architecture">
      <div className="row">
        <h2 id="architecture-heading">Model architecture</h2>
        {status && <small role="status">{status}</small>}
      </div>
      <span className="architecture-select-control">
        <select
          disabled={busy || inspecting}
          aria-labelledby="architecture-heading"
          aria-describedby="architecture-description"
          value={arch.id}
          onChange={(e) => change(preset(e.target.value as Family))}
        >
          {ids.map((id) => (
            <option key={id} value={id}>
              {families[id][0]}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" />
      </span>
      <p id="architecture-description">{families[arch.id][1]}</p>
      {input && (
        <dl className="architecture-summary">
          <div>
            <dt>Input</dt>
            <dd>
              {input.features.shape[0]} time steps × {input.features.shape[1]} features
            </dd>
          </div>
          <div>
            <dt>Output</dt>
            <dd>{input.label_order.length} signs</dd>
          </div>
          <div>
            <dt>Trainable parameters</dt>
            <dd>{problem ? "—" : parameters(arch).toLocaleString("en-US")}</dd>
          </div>
        </dl>
      )}
      {groups[arch.id].length > 0 && (
        <div className="row architecture-toggle">
          <button
            className="edit-architecture"
            type="button"
            aria-expanded={editing}
            aria-controls="architecture-editor"
            onClick={toggle}
          >
            <Icon name="chevronDown" size={16} />
            {inspecting ? "View architecture settings" : "Edit architecture"}
          </button>
          {custom && <small>Custom settings</small>}
        </div>
      )}
      {problem && !editing && <p role="alert">{problem}</p>}
    </div>
  );
}

function fieldError(key: Field, value: number, arch: Architecture) {
  const range = bounds(arch.id, key);
  if (!Number.isFinite(value)) return "Enter a value.";
  if (key !== "dropout" && !Number.isInteger(value)) return "Enter a whole number.";
  if (range && (value < range.minimum || (range.maximum !== undefined && value > range.maximum)))
    return "Use the range shown above.";
  if (range?.exclusiveMaximum !== undefined && value >= range.exclusiveMaximum)
    return "Use a value below " + range.exclusiveMaximum + ".";
  if (
    key === "heads" &&
    "heads" in arch &&
    Number.isInteger(arch.width) &&
    arch.width % value !== 0
  )
    return "Choose a number of heads that divides the width (" + arch.width + ") evenly.";
}

export function ArchitectureEditor({ arch, change, inspecting, busy, editing }: Props) {
  if (!groups[arch.id].length) return null;
  const original = preset(arch.id);
  const defaults: Settings = original;
  const values: Settings = arch;
  return (
    <fieldset
      id="architecture-editor"
      className="embedded-editor"
      aria-label="Architecture settings"
      disabled={busy || inspecting}
      hidden={!editing}
    >
      <div className="row">
        <h2>{families[arch.id][0]} settings</h2>
        {inspecting ? (
          <small>Read-only</small>
        ) : (
          <button type="button" disabled={same(arch, original)} onClick={() => change(original)}>
            <Icon name="retry" size={16} /> Reset to defaults
          </button>
        )}
      </div>
      <div className="architecture-groups">
        {groups[arch.id].map(({ title, keys }) => (
          <div className="architecture-group" key={title}>
            <h3>{title}</h3>
            {keys.map((key) => {
              const value = values[key]!;
              const range = bounds(arch.id, key);
              const [name, help] = fields[key];
              const error = fieldError(key, value, arch);
              const changed = value !== defaults[key];
              const id = "arch-" + key;
              return (
                <div className="architecture-field" key={key}>
                  <div className="row">
                    <label htmlFor={id}>{name}</label>
                    {range && (
                      <small id={id + "-range"}>
                        {range.minimum}
                        {range.exclusiveMaximum
                          ? " to below " + range.exclusiveMaximum
                          : "–" + range.maximum}
                      </small>
                    )}
                  </div>
                  <input
                    id={id}
                    aria-describedby={id + "-range " + id + "-help"}
                    aria-invalid={!!error}
                    type="number"
                    min={range?.minimum}
                    max={range?.maximum}
                    step={key === "dropout" ? "any" : 1}
                    value={Number.isFinite(value) ? value : ""}
                    onChange={(e) => change({ ...arch, [key]: e.target.valueAsNumber })}
                  />
                  <small id={id + "-help"}>
                    {error ? (
                      <strong role="alert">{error}</strong>
                    ) : key === "dropout" && value > 0 ? (
                      "Randomly sets " +
                      (value * 100).toLocaleString(undefined, { maximumFractionDigits: 4 }) +
                      "% of values to zero during training."
                    ) : (
                      help
                    )}
                    {changed && <span> Default {defaults[key]}.</span>}
                  </small>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
