# Landmark streams

What the extraction worker writes and how to read it back. To produce these streams, see
[Extract hands and pose](../how-to/extract-landmarks.md).

## What the worker saves

Each task has a separate immutable [stream schema](../../services/worker/src/signlab_worker/extraction/streams.py).
Every row uses the zero-based decoded frame index and signed source PTS rounded to microseconds.
The native tasks consume the same unmirrored, rotation-corrected RGB frame. Their VIDEO clocks
use relative integer milliseconds with increasing ticks. Preserve the original timestamps,
positive gaps and reset flags. Restart tracking on non-increasing time, a discontinuity over
100 ms or a skipped frame index. No face task runs.

- Each hand slot has 21 image points, the reported side and score when present, an identity
  local to the recording and an ambiguity flag. Assignment follows wrist and knuckle motion.
  A side change alone cannot swap identities. Ambiguity and long absences limit continuity.
  The raw side label depends on the source's mirror convention and needs operator review.
- A detected pose contains all 33 image landmarks, including eyes, nose, mouth corners,
  shoulders, elbows, wrists and hips. X and Y are fractions of image width and height.
  Z uses the model's relative depth scale, approximately in image-width units. The origin is
  the hand wrist or the pose hip midpoint respectively. These depths cannot be combined into
  a shared metric space. Smaller Z means closer to the camera.
- A measured point has a true mask independent of confidence. An empty detection produces a
  row with false masks. Never copy a previous frame. The in-memory synchronized view has
  shape N × 75 × 3 with NaNs for missing points and separate masks and scores. Pose coverage
  requires an anchor inside the image and visibility and presence at least 0.5 when supplied.
  Unknown scores are counted separately. Head uses the nose. Mouth requires both corners.

Stream keys include the source hash and group links, decoder and task versions, task bytes,
settings and schema. Detector boundaries, feature plans and timing observations stay out of
the key. A task failure discards that stream. A decode error discards the new prefix for all
tasks. Retry with the same command. Successful siblings survive. A mismatched timeline
cannot be joined. Only a complete set of requested streams earns a clip index, and only
a successful pass earns a collection version. Keep all IDs, versions and individual results
private. Share only reviewed aggregates, excluding identifying small groups.

## Read without retracking

`open_collection(store, review, version)` in [batch.py](../../services/worker/src/signlab_worker/extraction/batch.py)
yields the reviewed clip and verified streams. Pass them to the [views](../../services/worker/src/signlab_worker/extraction/views.py).
`primary_hand` uses the most complete unambiguous track and breaks ties by the earliest ID.
The output is raw float32 N × 21 × 3 in capture order. #66 requires at least ten observations,
a separate training permission review and a grouped split. Missing pose does not exclude
a usable hand. Existing raw hand inputs still use the [single-hand route](training-inputs.md).

For #76, `hands_only`, `pose_only` and `synchronized` require their respective streams.
Requesting two hands explicitly fails without simultaneous observations. Two raw hands have
126 coordinates, while a desktop plan has 63 positions and 63 velocities. Never substitute
one for the other. Interpolation, centering, motion features and subsets belong to #24.

## Checked on generated clips

The [historical inventory](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md#historical-inventory) stays separate from PopSign.
The following results use **only generated examples**.
The five labels are placeholders. Each file was unique and decodable. The local hand-only
run used PyAV 18.1.0 and MediaPipe 1.0.1 on Windows. The first clip includes runtime startup.

| Sign | Expected originals | Generated frames | Hand stream bytes | Time (ms) |
| --- | ---: | ---: | ---: | ---: |
| Hello | 60 | 12 | 4,378 | 5,645 |
| No | 71 | 12 | 4,378 | 275 |
| Please | 58 | 12 | 4,378 | 268 |
| Thank you | 53 | 12 | 4,378 | 295 |
| Yes | 68 | 12 | 4,378 | 285 |

Intervals alternated between 33 and 47 ms. As expected, there were no hand detections on
colored blocks. The next pass reused all five streams without decoding or tracking. A separate
generated MP4 with deterministic test trackers exercised the full 225-coordinate layout.
Changing only the pose identity produced 12 new pose calls and zero hand calls.
No historical recording was used to estimate PopSign visibility or cost.
