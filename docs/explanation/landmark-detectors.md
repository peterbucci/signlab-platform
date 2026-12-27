# Landmark detector alternatives

Keep [MediaPipe Hand Landmarker Full and Pose Landmarker Lite](../../apps/demo/resources/mediapipe-extraction-config-1.default.json)
as the offline extraction baseline. Revisit a detector when a repeatable recognition error
can be traced to the landmarks. All candidates below are **proposed**. SignLab has no
comparative results for them yet.

[Extraction epic #4](https://github.com/peterbucci/signlab-platform/issues/4) · [Roadmap](../ROADMAP.md) · [Browser performance protocol](../reference/performance.md)

## When to try a different detector

First, check the source frames. A missing elbow can mean the signer was outside the crop.
A missing second hand can be normal for a one-handed sign. In either case, a model that
always returns coordinates can hide the problem. Review visible and occluded examples
separately before deciding what to try.

| Candidate | When to revisit it | What to test | Main limitation |
| --- | --- | --- | --- |
| [MediaPipe Pose Full or Heavy](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) | Shoulder positions jump even when both shoulders stay visible during **Please**. | Swap Lite for Full first. Check whether the wrist path relative to the chest becomes more stable. Reuse the hand stream. | A heavier pose model can increase latency. It leaves finger tracking unchanged. |
| [MediaPipe Holistic](https://developers.google.com/edge/mediapipe/solutions/vision/holistic_landmarker) | The tracker assigns a hand to the wrong side near the face or when hands cross. | Compare integrated hand, pose and face tracking with the separate tasks. Count side swaps and time to recover. | Face processing adds work and needs a permitted use. Independent tasks let us vary their update rates. |
| [RTMW](https://arxiv.org/abs/2407.08634) | Hand location relative to the face still confuses **Hello** and **Thank you** after the feature comparison. | Test whether estimating body, hands and face together improves wrist-to-nose and wrist-to-mouth distances. | The [133-point 2D and 3D variants](https://github.com/Tau-J/rtmlib) need explicit coordinate mapping. Benchmark browser speed separately. |
| [HaMeR](https://geopavlakos.github.io/hamer/) | The hand stays visible but overlapping fingers obscure the closing motion in **No**. | Compare joint positions from a reconstructed 3D hand mesh with the existing fingertip tracks. | Reconstruction depends on the correct hand side. Inspect inferred hidden fingers and include hand detection in timing. |
| [Sapiens](https://github.com/facebookresearch/sapiens) | The tracker loses hands during overlap or contact with the face. | Use an offline comparison to check whether the estimated hand stays on the correct side through occlusion. | High compute cost. Check errors on held-out examples before considering a live trial. |
| [SDPose-Wholebody](https://huggingface.co/teemosliang/SDPose-Wholebody) | Unusual viewing angles or backgrounds repeatedly cause tracking failures. | Test whether hands stay localized across those conditions and whether fast finger motion is preserved. | Check frame-to-frame jitter and implausible poses, even when every point is present. |
| [OpenPose](https://github.com/CMU-Perceptual-Computing-Lab/openpose) | A published result worth reproducing used OpenPose. | Match its 2D layout and settings to separate detector differences from recognition model differences. | The [standard license](https://github.com/CMU-Perceptual-Computing-Lab/openpose/blob/master/LICENSE) limits use to internal noncommercial research. Review rights before any public deployment. |

A [2026 comparison of pose estimators for sign language translation](https://lrec.elra.info/lrec2026-ws-signlang-39)
found strong translation results for Sapiens and SDPose alongside substantial computing
costs. The study used a different task and dataset. Its findings motivate testing
occlusion and jitter here. They do not establish a ranking for SignLab's five ASL signs.

## What would justify a change?

1. **Locate the error.** Use [#43](https://github.com/peterbucci/signlab-platform/issues/43) to check whether the desktop and browser
   pipelines agree. Use [#76](https://github.com/peterbucci/signlab-platform/issues/76) to test trajectories, body anchors and a second
   hand from saved observations. If the issue is gesture timing or feature selection, fix
   that first. Review [#78](https://github.com/peterbucci/signlab-platform/issues/78) before extracting detailed facial features.
2. **Start small.** Pick one failure mode and one candidate. Pair difficult clips with
   ordinary examples from the same signs. Use approved development recordings, preserve
   the [split boundaries](https://github.com/peterbucci/signlab-platform/issues/25) and leave the final test set closed. A different
   detector needs video frames. For PopSign, reacquire only the needed archives, one at a
   time. Reuse unchanged streams and version new outputs separately.
3. **Measure tracking and recognition separately.** Use identical frames, timestamps,
   orientation and crops. Compare visible-point error, dropped tracks, side swaps, jitter
   and recovery time. For recognition, match examples, feature definitions, seeds and
   training budgets. Report per-sign recall, misses, false activations and exclusions.
   Keep difficult cases in the accounting even if a tracker fails.
4. **Check the cost.** Record extraction time, storage and peak memory. For a live
   candidate, verify code, weight and dependency licenses and use [#77](https://github.com/peterbucci/signlab-platform/issues/77)
   to measure processed frames per second, frame loss and 95th-percentile response time
   on the same device. Keep the baseline if the gain falls short of a target set before
   testing or the browser misses more gestures.

## Decision history

When a comparison is justified, link its issue from the candidate row. Append a dated
decision here so a later reader can tell why the team kept or dropped an option.

| Field | Record |
| --- | --- |
| Candidate and status | Exact model and version, date, and status (proposed, evaluated, adopted, deferred or rejected). |
| Hypothesis | Reproducible failure, baseline, expected benefit and acceptance target. |
| Evidence | Link to the issue and aggregate report. Include sample size, coverage, per-sign changes, device, latency and cost. Keep recordings, identities and individual results private. |
| Decision | What changed, what remains uncertain and what evidence would justify another trial. |
