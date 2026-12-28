# Session manifests

The private `signlab-sessions/1` file lists reviewed signing sessions for replay. The browser exports
one for you. See [Record and annotate sessions](../how-to/record-and-annotate-sessions.md).

## Fields

Use separate UTF-8 JSON files for development and sealed evaluation. Keep identifiers the same across
both, so one signer, recording or session cannot appear in each. Freeze the model, thresholds, playback
and scoring before opening evaluation. The [synthetic test](../../tests/test_sessions.py) shows the
structure.

The root has exactly `format` (`signlab-sessions/1`), `version` (a private token) and `sessions` (an
array). Tokens use 1–96 lowercase ASCII letters, digits, underscores or hyphens. Each session has these
fields.

| Fields | Meaning |
| --- | --- |
| `id`, `source`, `signer` | Opaque session, original recording and signer tokens. One continuous sequence per source. |
| `split` | `development` or `evaluation`, matching the file |
| `video`, `sha256` | `<source>.y4m` beside the manifest and its lowercase SHA-256. No subdirectories or symlinks. |
| `orientation`, `timelineReviewed` | `not_mirrored` and `true`, after checking playback against the original |
| `sourceStartUs`, `durationUs` | Original time of the first frame and playback duration, in integer microseconds |
| `approval` | `reference`, UTC `capturedAt` and `expiresAt` as `YYYY-MM-DDTHH:MM:SSZ`, `withdrawn` false, and `rawRetention`, `derivedFeatures` and `modelEvaluation` true. Use the earliest expiry within the [730-day limit](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/data-governance-policy.md). |
| `intervals` | Reviewed intervals in time order, without overlaps |

## Video

Use progressive 640 × 480, **native 30 FPS**, 8-bit planar 4:2:0 video. The Y4M header must include
`W640 H480 F30:1 Ip` and `C420`, `C420jpeg` or `C420mpeg2`. Each frame is `FRAME`, LF and 460,800
bytes. Older `F20:1` files need their own manifest. Mixed rates are rejected. Never duplicate or invent
frames to reach 30 FPS, because the detector counts frames.

Compare the beginning, middle and end with the original for orientation, cuts, speed and clock. Frame
*i* is at `sourceStartUs + round(i × 1,000,000 / fps)`, and *N* frames last
`round(N × 1,000,000 / fps)`. For example, 11 frames at 30 FPS last 366,667 µs.

## Intervals and labels

Each interval has integer `startUs` (included) and `endUs` (excluded) on the **original** clock,
`reviewed` true, `truncated` false, a `label` and an array of distinct `scenarios`. Follow the
[annotation protocol](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/collection-protocol.md).

| Label | Scenarios |
| --- | --- |
| `hello`, `no`, `please`, `thank_you`, `yes` | `fast`, `slow` or `close` where seen |
| `inactive` | `idle` or `pause` |
| `other` | `unrelated` movement |

Add `lost_hands` wherever you see it. Use an empty array when nothing applies. Missing labels are never
treated as negatives.

## Audit exit codes

| Exit | Meaning |
| --- | --- |
| 0 | Files are intact and each split has at least 100 signs, all five prompts, all seven scenarios and 1,800 seconds of reviewed negatives. Accuracy still needs [paired replay](performance.md#verify-detection-under-load). |
| 1 | Files are valid but coverage is incomplete. Check the missing counts. |
| 2 | An argument, review, split, timeline, manifest or video is invalid. Fix the source and rerun. |
