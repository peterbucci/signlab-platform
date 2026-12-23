import { useState, type ReactNode } from "react";

export function Identifier({ children, value }: { children: ReactNode; value?: string }) {
  const [label, set] = useState("Copy");
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      set("Copied");
    } catch {
      set("Select text to copy");
    }
  }
  return (
    <span className="identifier">
      <code>{children}</code>
      <button
        type="button"
        className="quiet"
        onBlur={() => set("Copy")}
        onClick={(e) =>
          void copy(value ?? e.currentTarget.previousElementSibling?.textContent ?? "")
        }
      >
        {label}
      </button>
    </span>
  );
}

export function Status({ children }: { children: string }) {
  return (
    <span className="pill" data-status={children}>
      {children}
    </span>
  );
}

type Row = { key: string; title: string; subtitle: string; meta: string; detail: () => ReactNode };
export function BrowserList({
  rows,
  label,
  initial,
}: {
  rows: Row[];
  label: string;
  initial?: string;
}) {
  const [term, filter] = useState("");
  const [key, choose] = useState(initial);
  const matches = rows.filter((r) =>
    [r.title, r.subtitle, r.meta, r.key]
      .join(" ")
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const current = matches.find((r) => r.key === key) ?? matches[0];
  return (
    <div className="browser-list">
      <div>
        <input
          type="search"
          aria-label={"Search " + label}
          placeholder={"Search " + label}
          value={term}
          onChange={(e) => filter(e.target.value)}
        />
        {matches.map((row) => (
          <button
            key={row.key}
            className="list-row"
            aria-pressed={row === current}
            onClick={() => choose(row.key)}
          >
            <strong>{row.title}</strong>
            <small>{row.subtitle}</small>
            <small>{row.meta}</small>
          </button>
        ))}
        {!current && (
          <p role="status">
            {rows.length ? "No matching " + label + "." : "No " + label + " available."}
          </p>
        )}
      </div>
      {current && (
        <div className="resource stack" key={current.key}>
          {current.detail()}
        </div>
      )}
    </div>
  );
}
