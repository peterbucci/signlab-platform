import study from "../../../resources/grid.json";

export const { cells, labels, matched_train: trainingClips } = study;
const models = {
  "dense-459-v1": "Dense + Attention",
  "mamba-v1": "Mamba",
  "cnn-transformer-v1": "CNN + Transformer",
};
const inputs = { A: "Hand only", "A-image": "Image path", "A-body": "Body path" };
export type Choice = keyof typeof cells;
export type Cohort = "matched" | "full";
export type Cell = (typeof cells)[Choice];

export const model = (id: Choice) => models[cells[id].family as keyof typeof models];
export const input = (id: Choice) => inputs[cells[id].plan as keyof typeof inputs];
export const title = (id: Choice) => model(id) + " · " + input(id);

export const matrix = Object.keys(models).map((family) =>
  Object.keys(inputs).map((plan) => (family + "__" + plan) as Choice),
);

const choices = matrix.flat();
export const nominees = study.shortlist.map((key) => title(key as Choice));
const initial = choices.find((id) => id === study.shortlist[1]) ?? "dense-459-v1__A-image";

export function rank(id: Choice, cohort: Cohort) {
  // Share the rank for identical counts, regardless of the report's display order.
  const value = cells[id][cohort].correct;
  const column = choices.filter((key) => cells[key].plan === cells[id].plan);
  return 1 + column.filter((key) => cells[key][cohort].correct > value).length;
}

function references(pick: Choice) {
  const others = choices.filter((id) => id !== pick);
  const sameModel = others.filter((id) => cells[pick].family === cells[id].family);
  const sameInput = others.filter((id) => cells[pick].plan === cells[id].plan);
  return { sameModel, sameInput };
}

function compareWith(pick: Choice, requested: string | null) {
  const { sameModel, sameInput } = references(pick);
  const alternatives =
    cells[pick].plan === "A" ? [...sameInput, ...sameModel] : [...sameModel, ...sameInput];
  return alternatives.find((id) => id === requested) ?? alternatives[0]!;
}

export function gridLink(pick: Choice, other: Choice, set: Cohort) {
  return "#grid?" + new URLSearchParams({ pick, ref: compareWith(pick, other), set }).toString();
}

export function selection(hash: string) {
  const q = new URLSearchParams(hash.split("?")[1]);
  const set: Cohort = q.get("set") === "full" ? "full" : "matched";
  const pick = choices.find((id) => id === q.get("pick")) ?? initial;
  return { pick, reference: compareWith(pick, q.get("ref")), set, ...references(pick) };
}

// Each pair is stored in just one direction. Reversing a comparison exchanges
// gains and losses, but ties remain ties for the number of seed wins.
type Contrast = { gains: number; losses: number; seeds: { delta: number }[] };
const pairs: Record<string, Record<string, Record<Cohort, Contrast>>> = study.pairs;
export function difference({ pick, reference, set }: ReturnType<typeof selection>) {
  const forward = pairs[pick]?.[reference]?.[set];
  const edge = forward ?? pairs[reference]![pick]![set];
  const gains = forward ? edge.gains : edge.losses;
  const losses = forward ? edge.losses : edge.gains;
  const wins = edge.seeds.filter((s) => (forward ? s.delta > 0 : s.delta < 0)).length;
  return { gains, losses, wins };
}
