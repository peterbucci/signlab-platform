# Landmark streams

What the extraction worker saves and how to read it back. To produce these streams, see
[Extract hands and pose](../how-to/extract-landmarks.md).

## What the worker saves

Hands and pose are saved as separate, immutable streams. See the
[schema](../../services/worker/src/signlab_worker/extraction/streams.py). Each row has the decoded frame
index and the source time in microseconds. There is no face tracking.

| Part | Contents |
| --- | --- |
| Each hand slot | 21 points, the reported side and score, a track ID local to the recording and an ambiguity flag. The side depends on whether the source was mirrored, so review it. |
| Pose | All 33 points, including the head, shoulders, elbows, wrists and hips |
| Coordinates | X and Y are fractions of the unmirrored image. Z is relative to the hand's wrist or the hip midpoint, and smaller is closer. **Never combine hand and pose depth.** |
| Missing points | False masks. A frame without a detection still has a row. Earlier frames are never copied. |

- Tracking restarts when time does not increase, a frame is skipped or a gap is over 100 ms.
- Pose coverage needs the point inside the image, with visibility and presence of at least 0.5 when
  reported. The head uses the nose, and the mouth needs both corners.
- A new source, decoder, task file, setting or schema makes a new stream. Feature plans do not.
- A tracking failure discards that stream and keeps the other. A decoding error discards both. Run the same
  command again to resume.
- Keep IDs, versions and individual results private. Share only reviewed totals that cannot identify a
  small group.

## Read without retracking

`open_collection(store, review, version)` in
[batch.py](../../services/worker/src/signlab_worker/extraction/batch.py) yields each reviewed clip and its
verified streams. Pass them to the [views](../../services/worker/src/signlab_worker/extraction/views.py).

| View | Result |
| --- | --- |
| `primary_hand` | Float32 N × 21 × 3 from the most complete unambiguous track. Ties use the earliest ID. |
| `hands_only`, `pose_only`, `synchronized` | The named streams. The synchronized view is N × 75 × 3 with NaN for missing points, plus masks and scores. |

Asking for two hands fails if they were never seen together. Two raw hands have 126 coordinates, and so does
a desktop plan (63 positions and 63 velocities), but they are not interchangeable. Training still needs at
least ten observations, its own permission review and a grouped split.
