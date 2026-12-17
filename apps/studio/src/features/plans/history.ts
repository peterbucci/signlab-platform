import { digest, isPlan, type FeaturePlan } from "./contract";

export interface Version {
  readonly name: string;
  readonly plan: FeaturePlan;
  readonly hash: string;
  readonly archived: boolean;
}

const key = "signlab.studio.plans.v1";

export function read(): readonly Version[] {
  const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (
    !Array.isArray(data) ||
    !data.every(
      (v: Version) =>
        v &&
        typeof v.name === "string" &&
        typeof v.archived === "boolean" &&
        isPlan(v.plan) &&
        digest(v.plan) === v.hash,
    )
  )
    throw Error("Invalid history");
  return data as Version[];
}

export function write(before: readonly Version[], next: readonly Version[]) {
  if (JSON.stringify(read()) !== JSON.stringify(before))
    throw Error("History changed in another tab");
  localStorage.setItem(key, JSON.stringify(next));
}
