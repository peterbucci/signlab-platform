import catalog from "../../resources/comparison-models-v1.json";
import { DESKTOP_DECISION_POLICY, DESKTOP_LABELS, exactJson } from "../inference/candidateDecision";
import { readBoundedResponse } from "../network/readBoundedResponse";
import type { VerifiedModelBundle } from "./modelBundleSession";

export type ModelId = keyof typeof catalog;

export const modelNames = {
  "desktop-dense": "Dense + Attention #459",
  "desktop-tcn": "TCN #439",
  "desktop-lstm": "LSTM #417",
} as const satisfies Record<ModelId, string>;

export function isDesktopModel(value: unknown): value is ModelId {
  return typeof value === "string" && Object.hasOwn(catalog, value);
}

// Only the local launcher may supply a reviewed and verified subset. The catalog
// orders the checkpoints by their historical desktop feedback.
export const installedModels = Object.keys(catalog)
  .filter(isDesktopModel)
  .filter((id) => import.meta.env.SIGNLAB_COMPARISONS?.includes(id));

export interface ModelSelection {
  readonly primary: ModelId;
  readonly compare: boolean;
  /** Local side-by-side trial. Never a primary or part of the original catalog. */
  readonly experimental?: boolean;
}

export interface DesktopBundle {
  readonly id: ModelId;
  readonly version: "1";
  readonly selection: ModelSelection;
}

// Preserve the synthetic reference tests without requiring or fabricating an
// unrelated 64-frame model bundle for an original 30-frame checkpoint.
export type InferenceBundle = DesktopBundle | VerifiedModelBundle;

export interface ModelBytes {
  readonly modelId: ModelId;
  readonly modelBuffer: ArrayBuffer;
}

function invalid(): never {
  throw new Error("comparison.asset.invalid");
}

export async function verifyDesktopModel(
  id: ModelId,
  buffer: ArrayBuffer,
  preprocessing: string,
): Promise<void> {
  if (!isDesktopModel(id)) invalid();
  if (catalog[id].preprocessing !== preprocessing)
    throw new Error("comparison.preprocessing.invalid");
  if (
    catalog[id].decisionPolicy !== DESKTOP_DECISION_POLICY ||
    !exactJson(catalog[id].labels, DESKTOP_LABELS)
  )
    throw new Error("comparison.decision.invalid");
  if (buffer.byteLength !== catalog[id].bytes) invalid();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if ("sha256:" + digest !== catalog[id].sha256) invalid();
}

async function loadDesktopModel(id: ModelId, signal: AbortSignal) {
  if (!installedModels.includes(id)) invalid();
  const response = await fetch("/comparison/" + id + ".onnx", {
    signal,
    mode: "same-origin",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  if (!response.ok || response.redirected) invalid();
  const buffer = await readBoundedResponse(response, catalog[id].bytes, invalid);
  if (buffer.byteLength !== catalog[id].bytes) invalid();
  // The inference worker checks the digest of the actual transferred bytes.
  return buffer;
}

export async function loadSelectedModels(bundle: DesktopBundle, signal: AbortSignal) {
  const { primary, compare } = bundle.selection;
  if (primary !== bundle.id || !installedModels.includes(primary)) invalid();
  const peers = compare ? installedModels.filter((id) => id !== primary) : [];
  return Promise.all(
    [primary, ...peers].map(async (modelId): Promise<ModelBytes> => ({
      modelId,
      modelBuffer: await loadDesktopModel(modelId, signal),
    })),
  );
}
