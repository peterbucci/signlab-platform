# Test recognition accuracy

Use the [guided accuracy test](../../apps/demo/README.md#guided-accuracy-test) to compare the
installed classifiers on a shared camera stream. Each sign appears once per round across ten
shuffled rounds. Score the first visible guess against the requested sign, including missed
attempts. Ordinary motion and stillness have separate checks. The resulting report assumes the
signer followed the prompts. It cannot identify the exact end of a sign or explain why an
attempt produced no visible result. Use [reviewed replay](replay-saved-gestures.md) for those measurements.

## Choose the pacing

Use automatic pacing for continuous timing comparisons. Manual review allows a one-second
settling interval after each prompt and suspends capture before rendering the review. The preview
and loaded workers remain available. Resuming resets the motion baseline and frame gap counters.
Time spent reviewing and preview frames during the pause are excluded from the measured interval.
Compare runs with the same pacing. Separate diagnostic downloads contain private coordinates and
must stay out of benchmark reports.
