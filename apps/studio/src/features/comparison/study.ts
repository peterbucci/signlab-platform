import summary from "../../../resources/summary.json";

// The reviewed #99 snapshot has one feature plan, split and label order for every run.
export const study = summary;
export const signs = study.labels.map((sign) => sign[0]?.toUpperCase() + sign.slice(1));
export const seeds = [42, 43, 44];
export const limit = 4;

const display = {
  "mamba-v1": ["Mamba", "#00786b", "Selective state updates"],
  "dense-459-v1": ["Dense + Attention", "#6354be", "Weighted sum of frame features"],
  "cnn-transformer-v1": ["CNN + Transformer", "#b55115", "Convolution and self-attention"],
  "tcn-439-v1": ["TCN", "#2664a6", "Dilated causal convolutions"],
  "transformer-v1": ["Transformer", "#ad3568", "Full self-attention"],
  "lstm-417-v1": ["LSTM", "#627020", "Two recurrent layers and attention"],
  "gru-v1": ["GRU", "#804f2c", "Final recurrent state"],
} as const;

type Family = keyof typeof study.families;
function model(id: Family) {
  const [name, color, encoder] = display[id];
  return { id, name, color, encoder, ...study.families[id], replay: study.replay.by_family[id] };
}

export type Model = ReturnType<typeof model>;
export const models = (Object.keys(study.families) as Family[])
  .map(model)
  .sort((a, b) => b.correct - a.correct || a.trainable_parameters - b.trainable_parameters);

export function percent(value: number) {
  return (value * 100).toFixed(2) + "%";
}

export function points(delta: number) {
  return (delta > 0 ? "+" : "") + (delta * 100).toFixed(2);
}

export function sum(values: number[]) {
  return values.reduce((total, n) => total + n, 0);
}

export const panels = {
  recall: "By sign",
  confusion: "Confusion",
  seeds: "Seeds",
  curves: "Training",
  compute: "Performance",
  replay: "Replay",
};

export type Panel = keyof typeof panels;
export const modes = { counts: "Counts", rows: "By true sign", columns: "By prediction" };
export type Mode = keyof typeof modes;

export interface Selection {
  models: readonly Model[];
  view: Panel;
  seed: number;
  pooled: boolean;
  mode: Mode;
}

export function selection(hash: string): Selection {
  const params = new URLSearchParams(hash.split("?")[1]);
  const ids = params.get("models")?.split(",");
  const selected = models.filter((m) => ids?.includes(m.id)).slice(0, limit);
  const view = params.get("view") ?? "";
  const mode = params.get("mode") ?? "";
  const seed = Number(params.get("seed"));
  return {
    models: selected.length ? selected : models.slice(0, 2),
    view: Object.hasOwn(panels, view) ? (view as Panel) : "recall",
    seed: seeds.includes(seed) ? seed : 42,
    pooled: params.get("pool") !== "single",
    mode: Object.hasOwn(modes, mode) ? (mode as Mode) : "counts",
  };
}

export function resultsLink({ models, view, seed, pooled, mode }: Selection) {
  return (
    "#results?view=" +
    view +
    "&models=" +
    models.map((m) => m.id).join(",") +
    "&seed=" +
    seed +
    (pooled ? "" : "&pool=single") +
    (mode === "counts" ? "" : "&mode=" + mode)
  );
}

export function selectResults(next: Selection) {
  // Controlled inputs must see the new selection during the change event. Native
  // fragment navigation waits until the next task to deliver hashchange.
  window.history.pushState(null, "", resultsLink(next));
  window.dispatchEvent(new Event("hashchange"));
}
