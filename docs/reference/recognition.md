# Recognition behavior

How the camera tools detect a gesture, prepare it for a classifier and cope with delays. To set them
up, see [Turn on local recognition](../how-to/enable-local-recognition.md).

## Detection

The three original models request 30 FPS and track one hand, without pose. Motion uses x, y and z for
all 21 landmarks.

| Rule | Value |
| --- | --- |
| Start | Third consecutive moving frame |
| End | Six quiet frames. Missing hands count as quiet but add no samples. |
| Shortest clip | Ten observations |
| Cooldown | Five frames |
| Gap that resets tracking | Over 100 ms |

Each model ranks five labels and always returns the highest, even when the motion is ambiguous. The
real frame rate depends on the device. The browser tracker and the original Python tracker can produce
different landmarks. The exact thresholds are in the
[resource notes](../../apps/demo/resources/README.md#desktop-detection-and-inference).

## Preprocessing

The originals use the v1 transform. The experimental model needs corrected v2 features in the same
shape. The worker checks the plan before loading a model and computes each version from the raw frames.
See the [shared desktop plans](../../packages/contracts/desktop/README.md).

## Recognition under load

Tracking continues while a sign is classified. The tracker holds one active frame and one replaceable
pending frame, and the classifier takes one decision at a time.

| Situation | Result |
| --- | --- |
| A second sign finishes before the first reply | The first reply is dropped and you are asked to repeat the sign |
| A reply takes over 450 ms | It is withheld |
| One second of steady input or a new classification | The warning clears |
| The classifier stalls for two seconds | The camera stops. Choose **Retry setup**, then start it again. |

The [fallback policy](../../apps/demo/resources/live-overload-v1.json) never changes the camera rate,
resolution, model or detector. It keeps at most 528 frames of landmark history.

## Speech

**Speak recognized signs on this device** uses a local English voice when one is available. It starts
off, skips uncertain signs and stops when the session ends.
