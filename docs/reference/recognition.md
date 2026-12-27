# Recognition behavior

How the local demo detects a gesture, prepares it for a classifier and copes with delays. To set it
up, see [Turn on local recognition](../how-to/enable-local-recognition.md). For scoring and
downloaded files, see [recognition reports](recognition-reports.md).

## Detection

The three original models request 30 FPS and track one hand without pose estimation. Motion uses x,
y and z for all 21 hand landmarks. A clip starts on the third consecutive moving frame and ends
after six quiet frames. Visible settling frames stay in the clip. Missing hands count toward
settling without adding rows. After at least ten observations, the detector sends a completed clip
for classification and enters a five-frame cooldown. Each model ranks five labels and returns the
highest even if the motion is ambiguous. Browser MediaPipe Tasks and the original Python Hands
tracker can produce different landmarks. The actual frame rate depends on the device.

## Preprocessing compatibility

The three installed models use the original v1 transform. The worker checks the required plan for
every model before loading it, including peers in comparison mode. Each diagnostics download
identifies the plan used for its clips. The experimental model has the same input shape but requires
corrected v2 features. The worker computes both tensors separately from the raw frames.

See the [shared desktop plans](../../packages/contracts/desktop/README.md) for the transform order and
Python checks.

## Recognition under load

Tracking continues while a sign is being classified. The landmark worker accepts one active frame
and one replaceable pending frame. The classifier accepts one decision at a time. If a second event
finishes before a response arrives, the demo asks you to repeat the sign and suppresses the
superseded response. A gap over 100 ms interrupts active tracking. Normal hand withdrawal can still
end a sign.

The [fallback policy](../../apps/demo/resources/live-overload-v1.json) leaves the camera rate,
resolution, model and detector settings unchanged. It limits landmark history to the detector window
and 528 frames. A reply older than 450 ms from submission on either the processing or media clock is
withheld. This safety limit is separate from the stricter p95 presentation targets. After one second
of steady input or a fresh classification the warning clears. If a classifier stalls for two
seconds, the camera stops. Choose **Retry setup** and start the camera again.

Scripted delay results are in the
[performance history](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md#scripted-delays-and-stalls).

## Speech

During recognition, **Speak recognized signs on this device** uses a local English voice when
available. Speech starts off, skips uncertain signs and stops when the session ends.
