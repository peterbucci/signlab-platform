# Test recognition accuracy

Sign along with on-screen prompts and compare every installed model on the same gestures. You need
[local recognition](enable-local-recognition.md) turned on. The result assumes you
followed the prompts. It cannot identify the exact end of a sign or qualify a device. Use
[reviewed replay](replay-saved-gestures.md#replay-a-reviewed-session) for those
measurements.

## Run the guided test

With the local models installed, choose **Evaluation** → **Guided Recognition Test** and **Start
camera**. Frame one signing hand in the mirrored preview. Choose **Begin test** and keep the tab
visible. Every installed desktop classifier sees the same detected clip, regardless of the selection
in **Live Recognition**.

- Leave **Advance automatically** checked for a hands-free test of about six minutes. Landmark
  review is off by default. Check **Review gestures after the test** to inspect attempts afterward.
- Uncheck **Advance automatically** before starting to pause and review every prompt. This enables
  in-memory hand coordinates. Each prompt gets one second to settle, then recognition pauses with
  the camera preview still on. Review time is excluded from processed FPS.

During the test, use **Advance automatically** below the progress bar to change pace. Unchecking it
pauses after the current prompt without restarting the timer or changing scores. While paused,
**Continue** advances one prompt. Checking the box starts the next prompt immediately and keeps the
test moving. Choose **View results** after the last manual check.

Switching pace during the test preserves your review setting. If you started with scores only,
select **Review remaining prompts** at a pause to keep hand coordinates from the next prompt onward.
Earlier scores still count. Review and downloads use the original prompt numbers.

Each of ten rounds shuffles Hello, No, Please, Thank you and Yes. Wait through two seconds of
preparation, then sign once when **Sign now** appears. Return to rest within four seconds. Each
round ends with a four-second no-sign check, alternating between rest and ordinary movement. Follow
each prompt once even if the last guess was wrong. **End test** stops early and scores finished
prompts. Hiding the tab stops the camera. Leaving the page clears the test.

Use automatic pacing for continuous timing comparisons. Manual review allows a one-second
settling interval after each prompt and suspends capture before rendering the review. The preview
and loaded workers remain available. Resuming resets the motion baseline and frame gap counters.
Time spent reviewing and preview frames during the pause are excluded from the measured interval.
Compare runs with the same pacing. Separate diagnostic downloads contain private coordinates and
must stay out of benchmark reports.

See [how the test is scored](../reference/recognition-reports.md#guided-test-scoring) before
comparing percentages. **Download summary** saves the aggregate counts.

## Review a missed or incorrect gesture

Use manual review to pause between prompts, or enable review before starting an automatic test. The
**Attempt** list includes completed signs, misses and no-sign checks. **Previous attempt** and
**Next attempt** change the displayed evidence without changing the score. When paused, **Current
sign** continues to show the prompt you just finished.

- Use **Jump to event** or the slider's arrow keys to step through the movement. Shading marks
  retained observations. A gap in the motion line means the detector had no motion comparison.
  **Hand landmarks** shows all 21 normalized XYZ points. The drawing mirrors the preview, while the
  table shows the coordinates the detector received.
- Check the clip start, last retained frame and finalization separately. Losing sight of a hand can
  end a sign without adding samples. Look for a reset, short clip, unfinished motion, or a clip that
  began outside the prompt before interpreting a miss as a classification error.
- Compare each model's label and score for the same clip. A reply that never reached the screen is
  marked **unpresented**. Scores describe the model's guess and do not certify correctness.

Coordinates stay in tab memory. **Download attempt** saves the selected prompt and its surrounding
context. After the test, **Download diagnostics** saves all recorded attempts. **Discard
diagnostics** clears the review but leaves your scorecard and any downloaded files. See
[what a diagnostics file contains](../reference/recognition-reports.md#attempt-diagnostics).

## Test different start and end frames

1. For a blind review, check **Hide predictions until review** before **Begin test**. This enables
   gesture review, hides the live guesses and starts with the tracked part of each prompt. For a
   regular review, the markers start at the first presented clip when all its inputs are available.
   A missed sign can still have enough tracked frames to rescore.
2. Pause between prompts or finish the test. In **Attempt review**, move the frame slider with the
   arrow keys. Choose **Set start** and **Set end** or press **I** and **O** with the slider
   focused. Both endpoints count. **Reset range** restores the initial markers without changing a
   saved score.
3. Choose **Save and compare** for a blind review or **Rescore selection** for a regular review.
   Play or scrub both clips on the original timeline. The predictions table keeps the first blind
   selection separate from later edits. **Reveal original without saving** skips the blind review
   for one attempt. **Reveal all results** unlocks the summary and downloads for the entire test.
   Once you see a result, further changes to that attempt count as exploratory.
4. **Discard review** removes the edited scores and boundaries for one attempt. **Discard
   diagnostics** on the results screen clears the underlying samples and all reviews. The original
   summary and diagnostic files keep the live scores. Edited ranges and individual reviewed
   predictions stay in this tab.

See the [rules for a valid range](../reference/recognition-reports.md#reviewed-start-and-end-frames).

## Compare automatic and reviewed recognition

For a private guided run, start the local demo with the three verified desktop models. In **Guided
Recognition Test**, turn on **Hide predictions until review** and turn off **Advance
automatically**. Sign once per prompt. Mark where the movement actually started and ended, then
choose **Save and compare** before seeing the prediction. Include the rest and movement checks. If
you cannot select a valid interval, reveal the original and continue. Record difficult attempts too.

After the test, finish reviewing or explicitly reveal the remaining results. **Error Analysis**
compares the original and reviewed scores by model. Select a sign to narrow the comparison. A
partial test is useful for checking the workflow. For development evidence, complete all rounds,
inspect exclusions and control durations, and repeat the run before drawing conclusions.

**Download analysis** saves the aggregate comparison for all signs. See
[how pairs are counted and excluded](../reference/recognition-reports.md#paired-analysis).
