import study from "../../resources/public-study-v1.json";

export type Cohort = keyof typeof study.clipsByLabel;
export const classifiers = [...new Set(study.rows.map((row) => row.model))];
export const inputs = [...new Set(study.rows.map((row) => row.input))];
export const seeds = study.seeds;

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

export function clips(cohort: Cohort) {
  return sum(study.clipsByLabel[cohort]);
}

// Each seed scores the same clips. The spread describes training variation only.
export function summarize(correct: number[], count: number) {
  const total = sum(correct);
  const mean = total / (count * correct.length);
  const scores = correct.map((n) => n / count);
  const sd = Math.sqrt(sum(scores.map((score) => (score - mean) ** 2)) / (scores.length - 1));
  return { total, mean, scores, sd };
}

export function compare(fixed: string, cohort: Cohort) {
  const byModel = classifiers.includes(fixed);
  return study.rows
    .filter((row) => (byModel ? row.model : row.input) === fixed)
    .map((row) => {
      const result = row[cohort];
      return {
        label: byModel ? row.input : row.model,
        ...summarize(result.correct, clips(cohort)),
        missing: result.missing,
        parameters: row.parameters,
        kib: Math.round(row.checkpointBytes / 1024),
        median: row.medianMs,
        p95: row.p95Ms,
        calls: clips("full") * seeds.length - row.full.missing,
      };
    });
}

export function percent(fraction: number) {
  return (100 * fraction).toFixed(2) + "%";
}
