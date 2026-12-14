# Continuous signing sessions for browser replay

The [performance protocol](PERFORMANCE.md) requires human-reviewed signing sessions. The
[upstream replay](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/reports/candidate-event-detector-constructed-replay-v1.md)
uses invented observations. The [historical clips and desktop attempts](MIGRATION.md) lack
evidence of permission for this evaluation and independent continuous-session labels.
The initial inventory found **zero verified sessions**. The shortfall is 100 target events
across all five prompts and 30 minutes of known negative input for the first comparison.

## Before reading private material

Have the data steward verify current permission for the intended purpose, feature derivation,
internal evaluation and retention using authoritative records. Check for withdrawal and expiry
before each use. Follow the
[collection and approval requirements](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/README.md)
before considering any new recording. Keep original media, annotations, derived copies,
identifiers, consent evidence and hashes in restricted storage outside the checkout and CI.
Keep identity mappings separate. Only release aggregate results with permission and review.

The checker validates the recorded assertions and file integrity. It cannot authenticate an
approval, inspect a pose, adjudicate a label, detect a revoked grant elsewhere or authorize use.
Quarantine uncertain inputs. Never set review flags to bypass a failed check.

## Prepare a private manifest

Use separate UTF-8 JSON manifests for development and sealed evaluation. Keep stable opaque
identifiers across both so the same signer, recording or session cannot cross splits. Use
development material for tuning. Freeze the model, thresholds, playback and scoring before
unsealing evaluation. The [synthetic test](../tests/test_sessions.py) illustrates the structure.

The root object has exactly `format` (the literal `signlab-sessions/1`), `version` (a private
revision token), and `sessions` (an array). Tokens use 1–96 lowercase ASCII letters, digits,
underscores or hyphens. Each session has these fields.

| Fields | Meaning |
| --- | --- |
| `id`, `source`, `signer` | Opaque session, original recording and signer tokens. One continuous sequence per source. |
| `split` | `development` or `evaluation`, matching the supplied manifest. |
| `video`, `sha256` | File named `<source>.y4m` beside the manifest and its lowercase SHA-256 hex digest. No subdirectories or symlinks. |
| `orientation`, `timelineReviewed` | Require `not_mirrored` and `true` after reviewing playback against the original. |
| `sourceStartUs`, `durationUs` | Original timestamp of playback frame zero and exact playback duration in integer microseconds. |
| `approval` | Object with opaque `reference`, UTC `capturedAt` and `expiresAt` in `YYYY-MM-DDTHH:MM:SSZ` format, `withdrawn` false, and `rawRetention`, `derivedFeatures`, `modelEvaluation` true. Use the earliest applicable expiry within the [730-day policy limit](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/data-governance-policy.md). |
| `intervals` | Chronological, non-overlapping array of reviewed intervals described below. |

Use progressive 640 × 480, 20 FPS, 8-bit planar 4:2:0 playback. The Y4M header must include
`W640 H480 F20:1 Ip` and one of `C420`, `C420jpeg` or `C420mpeg2`. Each frame begins with
`FRAME` and LF followed by 460,800 bytes. Compare the beginning, middle and end to the source.
Check orientation, cuts, speed and clock alignment. Frame *i* corresponds to
`sourceStartUs + i × 50000`. Subtract `sourceStartUs` from annotation times for the replay clock.
Exclude loops and incomplete playback from qualification.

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

## Run the offline check

Run from the repository root with Python 3.10+. Substitute restricted local manifest paths.
The first command reads only development material. The second is for the authorized evaluator
at qualification and checks both splits for leakage.

```sh
python -B tools/check_sessions.py "<development.sessions.private.json>"
python -B tools/check_sessions.py "<development.sessions.private.json>" --evaluation "<evaluation.sessions.private.json>"
```

The command reads every listed file to verify its digest. It writes a single
`signlab-session-audit/1` JSON report to stdout or a fixed error code on failure.
Review counts per prompt and scenario and remaining shortfalls for each split independently.
An omitted evaluation split appears as `null` and leaves cross-split separation unverified.

| Exit | Interpretation |
| --- | --- |
| 0 | Each supplied split passed integrity checks and contains at least 100 targets, all five prompts, all seven scenarios and 1,800 seconds of reviewed negatives. Recognition quality still needs [paired replay](PERFORMANCE.md). |
| 1 | Valid inputs with incomplete coverage. Inspect missing counts and zero-count categories. |
| 2 | Invalid arguments, review evidence, split, timeline, manifest or media. Correct the restricted source and rerun. |

Run `python -B -m unittest discover -s tests -v` for synthetic checks without private inputs.
