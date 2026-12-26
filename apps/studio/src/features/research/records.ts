import type { Summary } from "../../api/monitor";
export type Kind = "hands" | "pose";
export interface Unit {
  ordinal: number;
  stream: Kind;
  extraction_id: string;
  artifact_id: string;
  task: string | null;
  frames: number;
  detected: number;
  missing_shoulders: number | null;
  cached: boolean;
  sha256: string;
}
export interface Batch {
  job: string;
  receipt: string;
  streams: Kind[];
  units: Unit[];
}
export interface Source {
  id: string | null;
  dataset_id: string | null;
  dataset: string;
  route: "video" | "raw";
  origin: string;
  digest: string;
  permission: string;
  use: string;
  train: number;
  validation: number;
  eligible: number;
  duplicates: number;
  excluded: number;
  missing_files: number;
  unmatched: number;
  grouped: number;
  classes: Record<string, number>;
  clip_labels?: string[];
  features: string[];
  batches: Batch[];
}
export interface Study {
  experiment_id: string;
  id: string;
  name: string;
  revision: number;
  draft?: boolean;
  preparationBlock?: string;
  configured: boolean;
  trained: boolean;
  evaluated: boolean;
  scoring: Summary["status"] | null;
  preparing: Summary["status"] | "previewed" | "registered" | null;
  version_id: string | null;
  streams: Kind[];
  reuse_job: string | null;
  copied_from: string | null;
  job: { id: string; status: Summary["status"]; failed: number[] | null } | null;
}
export const hasDevelopmentSplit = (source: Source) => source.train + source.validation > 0;
export const approvedUse = (source: Source) =>
  hasDevelopmentSplit(source) ? "Extraction, training & validation" : "Extraction only";
export const format = (kinds: Kind[]) =>
  kinds.map((k) => (k === "hands" ? "Hands" : "Pose")).join(" + ");
export function compatible(dataset: Source | undefined, kinds: Kind[]) {
  return kinds.length
    ? (dataset?.batches.filter((b) => kinds.every((k) => b.streams.includes(k))) ?? [])
    : [];
}
export const steps = ["Dataset", "Extract", "Prepare", "Model", "Train", "Evaluate", "Register"];
export const stages = [
  "Select a registered version",
  "Requires an authorized dataset",
  "Requires approved development streams and a grouped split",
  "Review a verified processed dataset and configure a graph",
  "Train from a saved configuration and verified split",
  "Choose a private checkpoint and independent protocol",
  "Automatic private registration after successful evaluation",
];
