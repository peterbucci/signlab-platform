import { request } from "../../api/monitor";
import type { Source, Study } from "./records";

const write = <T>(path: string, body: unknown) =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(body),
  });

// Call only from an explicit desktop menu command. Retain the creation identity
// if the local service or response is lost, so a deliberate retry can reconcile it.
export async function createSample(prepare: () => Promise<{ error?: string }>) {
  const pending = "studio.pendingSample";
  const experiment_id = localStorage.getItem(pending) ?? crypto.randomUUID();
  localStorage.setItem(pending, experiment_id);
  const result = await prepare();
  if (result.error) return { error: result.error };

  const find = async () => {
    const rows = (await request<Source[]>("datasets")).filter(
      (s) =>
        s.dataset === "Five signs development" &&
        s.origin === "synthetic" &&
        s.route === "raw" &&
        s.train === 16 &&
        s.validation === 5 &&
        s.eligible === 21 &&
        s.grouped === 21 &&
        s.use === "extraction",
    );
    if (rows.length !== 1) throw Error("Unverified fixture");
    return rows[0]!;
  };
  let source = await find();
  if (!source.id) {
    await write("datasets", { digest: source.digest });
    source = await find();
  }
  if (!source.id) throw Error("Registration not confirmed");
  const previous = (await request<Study[]>("experiments")).find(
    (s) => s.experiment_id === experiment_id,
  );
  if (!previous) {
    await write("experiments", {
      name: "Generated sample " + experiment_id.slice(0, 8),
      experiment_id,
      version_id: source.id,
      streams: ["hands"],
    });
  } else if (previous.version_id !== source.id) throw Error("Sample conflict");
  localStorage.removeItem(pending);
  return { experimentId: experiment_id };
}
