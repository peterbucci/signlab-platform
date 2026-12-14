import catalog from "../../resources/comparison-models-v1.json";
import { readBoundedResponse } from "../network/readBoundedResponse";
import type { VerifiedModelBundle } from "./modelBundleSession";

export type AlternativeId = keyof typeof catalog;
export type ModelId = "tcn" | AlternativeId;

export const modelNames = {
  tcn: "Hand-local TCN",
  "attention-gru": "Attention GRU",
  "desktop-dense": "Dense + Attention #459",
} as const satisfies Record<ModelId, string>;

export function isAlternative(value: unknown): value is AlternativeId {
  return typeof value === "string" && Object.hasOwn(catalog, value);
}

// Only the local launcher supplies this list. Neither a URL parameter nor local
// storage can nominate another model or alter the pinned model contracts.
export const alternatives = (import.meta.env.SIGNLAB_COMPARISONS ?? []).filter(isAlternative);

export interface ModelSelection {
  readonly primary: ModelId;
  readonly compare: boolean;
}
// Only the interactive local demo changes its default. The reference harness
// must select a different pipeline explicitly to keep old reports comparable.
export const defaultSelection: ModelSelection = {
  primary:
    import.meta.env.SIGNLAB_BENCHMARK !== true && alternatives.includes("desktop-dense")
      ? "desktop-dense"
      : "tcn",
  compare: false,
};

const profiles = {
  tcn: { desktop: false, frameRate: 20 },
  "attention-gru": { desktop: false, frameRate: 20 },
  "desktop-dense": { desktop: true, frameRate: 30 },
} as const;

export function recognitionProfile(selection?: ModelSelection) {
  return profiles[selection?.primary ?? "tcn"];
}

export interface InferenceBundle extends VerifiedModelBundle {
  readonly selection?: ModelSelection;
}

export interface ModelBytes {
  readonly modelId: ModelId;
  readonly modelBuffer: ArrayBuffer;
}

function invalid(): never {
  throw new Error("comparison.asset.invalid");
}

export async function verifyAlternative(id: AlternativeId, buffer: ArrayBuffer): Promise<void> {
  if (!isAlternative(id) || buffer.byteLength !== catalog[id].bytes) invalid();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if ("sha256:" + digest !== catalog[id].sha256) invalid();
}

async function loadAlternative(id: AlternativeId, signal: AbortSignal) {
  if (!alternatives.includes(id)) invalid();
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

export async function loadSelectedModels(bundle: InferenceBundle, signal: AbortSignal) {
  const { primary, compare } = bundle.selection ?? { primary: "tcn", compare: false };
  // A single-hand desktop capture cannot supply the GRU's shoulder inputs.
  if (primary === "desktop-dense" && compare) invalid();
  const others = compare ? (["tcn", ...alternatives] as const).filter((id) => id !== primary) : [];
  return Promise.all(
    [primary, ...others].map(async (modelId): Promise<ModelBytes> => ({
      modelId,
      modelBuffer:
        modelId === "tcn"
          ? await bundle.bytesByRole.model.arrayBuffer()
          : await loadAlternative(modelId, signal),
    })),
  );
}
