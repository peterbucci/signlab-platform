export interface StageTimes {
  readonly hand: number;
  readonly pose: number;
  readonly normalization: number;
  readonly tracking: number;
}

export type TimingEvent =
  | { readonly kind: "ready" | "permissionStart" | "permissionEnd" | "stop" | "failure" | "late" }
  | {
      readonly kind: "callback";
      readonly seq: number;
      readonly mediaMs: number;
      readonly presented?: number;
    }
  | {
      readonly kind:
        | "captured"
        | "captureFailed"
        | "rejected"
        | "replaced"
        | "classificationDrop"
        | "dispatch"
        | "canceled";
      readonly seq: number;
    }
  | {
      readonly kind: "landmark";
      readonly seq: number;
      readonly processingMs: number;
      readonly stages?: StageTimes;
    }
  | {
      readonly kind: "detector";
      readonly seq: number;
      readonly usable: boolean;
      readonly valid: boolean;
    }
  | {
      readonly kind: "finalized";
      readonly seq: number;
      readonly endSeq: number;
      readonly startSeq?: number;
    }
  | {
      readonly kind: "request" | "reply" | "commit" | "present" | "unpresented";
      readonly requestId: number;
    };
export interface TimingSink {
  record(event: TimingEvent): void;
  readonly draining: boolean;
  // A manual review keeps the preview and workers alive. Only frames from the
  // most recent uninterrupted capture interval may reach the detector and UI.
  readonly paused?: boolean;
  readonly resumeSeq?: number;
  candidate?(id: number, startUs: number, lastUs: number): void;
  committedLabel?(id: number, label: import("./replayScoring").ReplayDecision["label"]): void;
  closing?(completion: Promise<void>): void;
}

export function excludedByPause(timing: TimingSink | undefined, seq: number): boolean {
  return timing?.paused === true || seq < (timing?.resumeSeq ?? 0);
}
