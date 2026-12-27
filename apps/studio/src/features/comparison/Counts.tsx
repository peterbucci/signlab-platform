import type { ReactNode } from "react";
import { sum } from "./format";

export function Counts({
  matrix,
  signs,
  mode,
  caption,
}: {
  matrix: number[][];
  signs: string[];
  mode: "rows" | "columns" | "counts";
  caption: ReactNode;
}) {
  const rows = matrix.map(sum);
  const columns = signs.map((_, i) => sum(matrix.map((row) => row[i] ?? 0)));
  return (
    <table className="matrix">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">True ↓</th>
          {signs.map((sign) => (
            <th scope="col" key={sign}>
              {sign}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.map((row, i) => (
          <tr key={i}>
            <th scope="row">{signs[i]}</th>
            {row.map((n, j) => {
              const total = mode === "columns" ? columns[j] : rows[i];
              const fraction = total ? n / total : 0;
              const label = mode === "counts" ? n : total ? (100 * fraction).toFixed(1) + "%" : "—";
              const description =
                signs[i] + " predicted as " + signs[j] + " · " + n + " of " + total;
              return (
                <td
                  key={j}
                  title={description}
                  className={i === j ? "correct-cell" : undefined}
                  style={
                    i !== j && n
                      ? {
                          backgroundColor:
                            "rgba(227, 126, 51, " + Math.min(0.52, 0.1 + fraction * 5) + ")",
                        }
                      : undefined
                  }
                >
                  {label}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
