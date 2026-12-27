# Test recognition accuracy

Sign along with on-screen prompts and compare every installed model on the same gestures. Turn on
[local recognition](enable-local-recognition.md) first. The score assumes you followed the prompts. To
measure exact sign boundaries, [replay a reviewed session](replay-saved-gestures.md#replay-a-reviewed-session).

## Run the guided test

1. Choose **Evaluation** → **Guided Recognition Test** and **Start camera**. Frame one signing hand.
2. Choose a pace.
   - Leave **Advance automatically** checked for a hands-free test of about six minutes. Check
     **Review gestures after the test** to inspect attempts afterward.
   - Uncheck it to pause after every prompt and review as you go.
3. Choose **Begin test** and keep the tab visible.
4. After two seconds of preparation, sign once when **Sign now** appears and return to rest within
   four seconds. Follow each prompt once, even if the last guess was wrong.
5. Choose **View results**. **Download summary** saves the totals.

Each of the ten rounds shuffles the five signs and ends with a no-sign check, alternating rest and
ordinary movement.

You can change **Advance automatically** during the test without changing scores. If you started
without review, **Review remaining prompts** at a pause keeps hand coordinates from then on. **End
test** scores the finished prompts. Hiding the tab stops the camera, and leaving the page clears the
test.

Compare only runs with the same pacing. Read [how the test is scored](../reference/recognition-reports.md#guided-test-scoring)
before comparing percentages.

## Review a missed or incorrect gesture

Pick a prompt from the **Attempt** list. It includes signs, misses and no-sign checks.

- **Jump to event** or the slider's arrow keys step through the movement. A gap in the motion line
  means the detector had nothing to compare.
- Check for a reset, a short clip, unfinished motion or a clip that began outside the prompt before
  blaming the classifier.
- Compare each model's label and score for the same clip. **Unpresented** means the reply never
  reached the screen.

**Download attempt** saves the selected prompt. **Download diagnostics** saves every recorded one
after the test. Both contain [private hand coordinates](../reference/recognition-reports.md#attempt-diagnostics),
so keep them out of Git and reports. **Discard diagnostics** clears the review and leaves your
scorecard and downloaded files.

## Test different start and end frames

1. For a blind review, check **Hide predictions until review** before **Begin test**.
2. In **Attempt review**, move the slider and choose **Set start** and **Set end**, or press **I** and
   **O**. Both endpoints count. **Reset range** restores the original markers.
3. Choose **Save and compare** for a blind review or **Rescore selection** for a regular one.

The table keeps your first blind selection separate from later edits. **Reveal original without
saving** skips one attempt. **Reveal all results** unlocks the whole test. Changes made after you see a
result count as exploratory. **Discard review** removes the edits for one attempt.

See the [rules for a valid range](../reference/recognition-reports.md#reviewed-start-and-end-frames).

## Compare automatic and reviewed recognition

1. Install all three desktop models. Turn on **Hide predictions until review** and turn off **Advance
   automatically**.
2. Sign once per prompt, including the rest and movement checks. Mark where the movement really
   started and ended, then choose **Save and compare** before seeing the prediction. If no range is
   valid, reveal the original and continue.
3. Finish or reveal the remaining reviews. **Error Analysis** compares original and reviewed scores by
   model and sign.
4. **Download analysis** saves the totals for all signs.

Complete every round and repeat the run before drawing conclusions. See
[how pairs are counted](../reference/recognition-reports.md#paired-analysis).
