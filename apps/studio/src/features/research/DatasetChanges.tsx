import { useEffect, useState } from "react";
import { request, Unpaired } from "../../api/monitor";
import { breakdown } from "../plans/breakdown";
import {
  describe,
  digest,
  isPlan,
  presets,
  requiresMask,
  type FeaturePlan,
} from "../plans/contract";
import type { Version } from "./models";
import type { Entry } from "./PreparationHistory";

type Props = {
  revision: string;
  version: Version;
  currentJob: string;
  currentId?: string;
  denied: (missing: boolean) => void;
};

function snapshot(entry: Entry | undefined) {
  if (
    !entry?.processed_id ||
    entry.job.handler !== "build" ||
    entry.job.status !== "succeeded" ||
    !entry.summary?.output ||
    !isPlan(entry.recipe) ||
    digest(entry.recipe) !== entry.digest
  )
    return null;
  const { recipe, summary } = entry;
  const plan = presets.find((p) => digest(p.plan) === entry.digest);
  const layout = describe(recipe);
  return {
    recipe,
    pins: summary.pins,
    output: entry.summary.output.sha256,
    plan: plan ? "Plan " + plan.name : "Custom plan",
    shape: layout.shape.join(" × "),
    streams: layout.streams.join(" + "),
    mask: requiresMask(recipe) ? "Required" : "None",
  };
}

function groupName(recipe: FeaturePlan, index: number) {
  const group = recipe.groups[index];
  if (!group) return "None";
  if (group.kind.startsWith("desktop-")) {
    const hand = group.hand === "primary" ? "Primary hand" : "Secondary hand";
    return (
      hand + (group.kind === "desktop-v1" ? " · historical centering" : " · corrected centering")
    );
  }
  const feature = breakdown({ ...recipe, groups: [group] })[0];
  return (
    feature?.name +
    " · " +
    feature?.detail +
    (group.scale === "none" ? "" : " · scaled by " + group.scale.replaceAll("-", " "))
  );
}

type Build = NonNullable<ReturnType<typeof snapshot>>;

function Comparison({ before, after, ordinal }: { before: Build; after: Build; ordinal: number }) {
  const a = before.recipe,
    b = after.recipe;
  const rows: [string, string | number, string | number][] = [
    ["Feature plan", before.plan, after.plan],
    ["Input shape", before.shape, after.shape],
    ["Landmarks", before.streams, after.streams],
    ["Primary hand", a.primary, b.primary],
    ["Maximum gap", a.max_gap_us / 1000 + " ms", b.max_gap_us / 1000 + " ms"],
    ["Maximum age", a.max_age_us / 1000 + " ms", b.max_age_us / 1000 + " ms"],
    ["Validity mask", before.mask, after.mask],
  ];
  for (let i = 0; i < Math.max(a.groups.length, b.groups.length); i++) {
    rows.push(["Feature group " + (i + 1), groupName(a, i), groupName(b, i)]);
  }
  const old = before.pins,
    current = after.pins;
  rows.push(
    ["Training clips", old.train, current.train],
    ["Validation clips", old.validation, current.validation],
  );
  const changes = rows.filter(([, from, to]) => from !== to);
  const notes: string[] = [];
  const clips = (ids: number[]) => ids.map((id) => id + 1).join(", ");
  const added = current.eligible.filter((i) => !old.eligible.includes(i));
  const removed = old.eligible.filter((i) => !current.eligible.includes(i));
  if (added.length)
    notes.push(
      (added.length === 1 ? "Clip " : "Clips ") +
        clips(added) +
        (added.length === 1 ? " is" : " are") +
        " now included.",
    );
  if (removed.length)
    notes.push(
      (removed.length === 1 ? "Clip " : "Clips ") +
        clips(removed) +
        (removed.length === 1 ? " is" : " are") +
        " now excluded.",
    );
  if (old.split !== current.split) notes.push("The training and validation split record changed.");
  if (old.code !== current.code || old.adapter !== current.adapter)
    notes.push("The preprocessing software changed.");
  // The order record also includes the plan and source binding. A different digest alone
  // does not prove that clips moved.
  if (old.order !== current.order && !changes.length)
    notes.push("The record of source landmarks and sample order changed.");
  if (before.output !== after.output) notes.push("The prepared data file changed.");
  else notes.push("The prepared data files are identical.");
  return (
    <>
      {changes.length > 0 ? (
        <table aria-label="Prepared dataset changes">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Version {ordinal}</th>
              <th>Current</th>
            </tr>
          </thead>
          <tbody>
            {changes.map(([name, from, to]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{from}</td>
                <td>{to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>The feature plan and clip counts are unchanged.</p>
      )}
      <p>{notes.join(" ")}</p>
    </>
  );
}

function History({ revision, version, currentJob, currentId, denied }: Props) {
  const [entries, set] = useState<Entry[] | null>();
  useEffect(() => {
    let live = true;
    void request<Entry[]>("experiments/" + revision + "/prepare")
      .then((items) => {
        if (live) set(items);
      })
      .catch((error) => {
        if (!live) return;
        if (error instanceof Unpaired) denied(false);
        else set(null);
      });
    return () => {
      live = false;
    };
  }, [revision, denied]);
  if (entries === undefined) return <p role="status">Comparing prepared datasets…</p>;
  if (!entries)
    return <p role="alert">Could not load preparation history. Close and reopen to retry.</p>;
  // Prepare lists recent jobs only. Never substitute an unrelated build or a preview.
  const before = snapshot(
    entries.find((e) => e.job.job_id === version.job && e.processed_id === version.processed_id),
  );
  const after = snapshot(
    entries.find(
      (e) => e.job.job_id === currentJob && (!currentId || e.processed_id === currentId),
    ),
  );
  if (!before || !after)
    return (
      <p>
        Both builds must be in recent preparation history to compare them. See the{" "}
        <a href={"#jobs/" + version.job}>saved build</a> and{" "}
        <a href={"#jobs/" + currentJob}>current build</a>.
      </p>
    );
  return <Comparison before={before} after={after} ordinal={version.ordinal} />;
}

export function DatasetChanges(props: Props) {
  const [open, show] = useState(false);
  return (
    <details className="dataset-changes" onToggle={(event) => show(event.currentTarget.open)}>
      <summary>Compare datasets</summary>
      {open && <History {...props} />}
    </details>
  );
}
