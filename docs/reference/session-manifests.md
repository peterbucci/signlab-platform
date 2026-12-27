# Session manifests

The private `signlab-sessions/1` file lists reviewed signing sessions for replay. The browser
exports one for you. To record, combine or check sessions, see
[Record and annotate sessions](../how-to/record-and-annotate-sessions.md).

## Fields

Use separate UTF-8 JSON manifests for development and sealed evaluation. Keep stable opaque
identifiers across both so the same signer, recording or session cannot cross splits. Use
development material for tuning. Freeze the model, thresholds, playback and scoring before
unsealing evaluation. The [synthetic test](../../tests/test_sessions.py) illustrates the structure.

The root object has exactly `format` (the literal `signlab-sessions/1`), `version` (a private
revision token), and `sessions` (an array). Tokens use 1–96 lowercase ASCII letters, digits,
underscores or hyphens. Each session has these fields.

| Fields | Meaning |
| --- | --- |
| `id`, `source`, `signer` | Opaque session, original recording and signer tokens. One continuous sequence per source. |
| `split` | `development` or `evaluation`, matching the supplied manifest. |
| `video`, `sha256` | File named `<source>.y4m` beside the manifest and its lowercase SHA-256 hex digest. No subdirectories or symlinks. |
| `orientation`, `timelineReviewed` | Require `not_mirrored` and `true` after reviewing playback against the original. |
| `sourceStartUs`, `durationUs` | Original timestamp of playback frame zero and playback duration rounded once to integer microseconds. |
| `approval` | Object with opaque `reference`, UTC `capturedAt` and `expiresAt` in `YYYY-MM-DDTHH:MM:SSZ` format, `withdrawn` false, and `rawRetention`, `derivedFeatures`, `modelEvaluation` true. Use the earliest applicable expiry within the [730-day policy limit](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/data-governance-policy.md). |
| `intervals` | Chronological, non-overlapping array of reviewed intervals described below. |

## Video

Use progressive 640 × 480, **native 30 FPS**, 8-bit planar 4:2:0 playback for the single-hand
demo. The Y4M header must include `W640 H480 F30:1 Ip` and one of `C420`, `C420jpeg` or
`C420mpeg2`. Each frame begins with `FRAME` and LF followed by 460,800 bytes. Keep historical
`F20:1` input in separate manifests for historical comparisons. The checker reads the rate from
the file and rejects mixed rates within a manifest. Never duplicate or interpolate frames to
reach 30 FPS. The detector counts moving and quiet frames, so changing cadence changes the clip.

Compare the beginning, middle and end to the original. Check orientation, cuts, speed and clock
alignment. Frame *i* corresponds to `sourceStartUs + round(i × 1,000,000 / fps)`. For *N* frames
set `durationUs = round(N × 1,000,000 / fps)`. For example, 11 frames at 30 FPS last 366,667 µs.
Subtract `sourceStartUs` from annotation times for the replay clock. Exclude loops and incomplete
playback from qualification.

## Intervals and labels

Each interval has integer `startUs` (inclusive) and `endUs` (exclusive) on the **original**
clock, `reviewed` true, `truncated` false, `label` and an array of distinct `scenarios`.
Follow the [annotation protocol](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/collection-protocol.md).
Keep ambiguous boundaries for adjudication. The checker does not infer a negative from missing
labels or turn an abstention into ground truth.

- Label completed targets `hello`, `no`, `please`, `thank_you` or `yes`. Mark `fast`, `slow`
  or `close` (closely spaced signs) where observed.
- Mark reviewed negative windows as `inactive` for `idle` and `pause`, or `other` for
  `unrelated` movement. Inactivity is timing context only.
- Mark `lost_hands` wherever observed. Use an empty array when no scenario applies.

## Audit exit codes

`tools/check_sessions.py` returns one of three codes.

| Exit | Interpretation |
| --- | --- |
| 0 | Each supplied split passed integrity checks and contains at least 100 targets, all five prompts, all seven scenarios and 1,800 seconds of reviewed negatives. Recognition quality still needs [paired replay](performance.md). |
| 1 | Valid inputs with incomplete coverage. Inspect missing counts and zero-count categories. |
| 2 | Invalid arguments, review evidence, split, timeline, manifest or media. Correct the restricted source and rerun. |
