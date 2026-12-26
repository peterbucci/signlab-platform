import { useEffect, useState, type ReactNode } from "react";

type Result = { error?: string; assets?: boolean };
declare global {
  interface Window {
    signlabDesktop?: Record<"start" | "install" | "sample", () => Promise<Result>> & {
      camera?: import("./Camera").CameraBridge;
    };
  }
}

export function Desktop({ children }: { children: ReactNode }) {
  const desktop = window.signlabDesktop;
  const [status, setStatus] = useState("Checking Docker, PostgreSQL and workers…");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void desktop
      .start()
      .then((result) => {
        if (active) {
          setStatus("");
          setError(result.error ?? "");
        }
      })
      .catch(() => {
        if (active) setError("Could not reach the local launcher.");
      });
    return () => {
      active = false;
    };
  }, [desktop]);
  if (!desktop || (!error && !status)) return children;
  return (
    <main className="stack" style={{ maxWidth: 640, margin: "12vh auto", padding: 32 }}>
      <div className="eyebrow">SignLab Studio · Local workspace</div>
      <h1>{error ? "Check local services" : "Opening Studio"}</h1>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <div className="vrow">
            <button className="btn primary" onClick={() => location.reload()}>
              Retry connection
            </button>
            <button
              className="btn"
              onClick={() =>
                void (async () => {
                  setError("");
                  setStatus("Installing service images. Keep Studio open…");
                  try {
                    const result = await desktop.install();
                    setStatus("");
                    setError(result.error ?? "");
                  } catch {
                    setError("Setup interrupted. Check Docker Desktop and retry.");
                  }
                })()
              }
            >
              Install service images
            </button>
          </div>
        </>
      ) : (
        <p role="status">{status}</p>
      )}
    </main>
  );
}
