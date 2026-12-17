import v2 from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v2.json";
import detector from "../../resources/desktop-detection-v1.json";
import contract from "../../resources/experimental-v1.json";
import { DESKTOP_DECISION_POLICY, DESKTOP_LABELS, exactJson } from "../inference/candidateDecision";
import { readBoundedResponse } from "../network/readBoundedResponse";

interface TrialRuntime {
  readonly streams: readonly string[];
  readonly recipe: string;
  readonly timingPolicy: string;
}

const singleHand: TrialRuntime = {
  streams: ["primary-hand"],
  recipe: v2.plan,
  timingPolicy: detector.format,
};

// Multi-stream trials must declare their own runtime. Never infer compatibility
// from a tensor's dimensions or silently fill missing streams with zeros.
export function supportsExperimentalTrial(
  requirements: unknown,
  runtime: TrialRuntime = singleHand,
): boolean {
  if (!requirements || typeof requirements !== "object") return false;
  return (
    "recipe" in requirements &&
    Boolean(runtime.recipe) &&
    requirements.recipe === runtime.recipe &&
    "timingPolicy" in requirements &&
    Boolean(runtime.timingPolicy) &&
    requirements.timingPolicy === runtime.timingPolicy &&
    "requiredStreams" in requirements &&
    Array.isArray(requirements.requiredStreams) &&
    requirements.requiredStreams.length > 0 &&
    new Set(requirements.requiredStreams).size === requirements.requiredStreams.length &&
    requirements.requiredStreams.every(
      (stream: unknown) => typeof stream === "string" && runtime.streams.includes(stream),
    )
  );
}

const bytes = Number(import.meta.env.SIGNLAB_EXPERIMENTAL_BYTES);
const expected = import.meta.env.SIGNLAB_EXPERIMENTAL_SHA256;
export const experimentalAvailable =
  Number.isSafeInteger(bytes) &&
  bytes > 0 &&
  bytes <= 2 * 1024 * 1024 &&
  typeof expected === "string" &&
  /^[a-f0-9]{64}$/.test(expected) &&
  supportsExperimentalTrial(contract) &&
  contract.preprocessing === v2.format &&
  contract.decisionPolicy === DESKTOP_DECISION_POLICY &&
  exactJson(contract.labels, DESKTOP_LABELS);

function invalid(): never {
  throw new Error("experimental.asset.invalid");
}

async function digest(buffer: ArrayBuffer): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The worker checks its own copy of the plan as well as the transferred model.
// Match training/records.py's sorted compact JSON for this flat plan. Python
// serializes the two 0.000001 constants in scientific notation.
export async function verifyExperimentalModel(buffer: ArrayBuffer): Promise<void> {
  if (!experimentalAvailable || buffer.byteLength !== bytes) invalid();
  const canonical = JSON.stringify(v2, Object.keys(v2).sort()).replaceAll(
    /:0\.000001(?=[,}])/g,
    ":1e-06",
  );
  if (
    (await digest(new TextEncoder().encode(canonical).buffer)) !== contract.planSha256 ||
    (await digest(buffer)) !== expected
  )
    invalid();
}

export async function loadExperimentalModel(signal: AbortSignal): Promise<ArrayBuffer> {
  if (!experimentalAvailable) invalid();
  const response = await fetch("/comparison/experimental.onnx", {
    signal,
    mode: "same-origin",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  if (!response.ok || response.redirected) invalid();
  const buffer = await readBoundedResponse(response, bytes, invalid);
  await verifyExperimentalModel(buffer);
  return buffer;
}
