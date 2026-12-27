import type { Entry } from "./Evaluate";
export function comparable(reference: Entry, other: Entry) {
  return (
    !!reference.report &&
    !!other.report &&
    reference.evaluation_id !== other.evaluation_id &&
    reference.selection.protocol === other.selection.protocol &&
    reference.selection.split === other.selection.split &&
    reference.report.tensor === other.report.tensor &&
    reference.report.scorer === other.report.scorer
  );
}
