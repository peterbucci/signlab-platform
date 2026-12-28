# Website redesign plan

**Publication is on hold.** This plan replaces the public layout in the
[Version 2 design](product-design.md). It needs approval in
[#125](https://github.com/peterbucci/signlab-platform/issues/125) before anyone builds it. Studio's design is
unchanged.

## The idea

The website should show what SignLab is for: **building sign recognition models, from video to live
recognition in the browser**. A visitor should see the software working before reading any numbers.

The current site has six pages of equal weight. A visitor can finish the tour without seeing real
software, and the drawing and simulated tour look as important as the product. The new site has two main
pages. Research becomes a supporting page.

## Pages

| Page | What it does |
| --- | --- |
| **Overview** | Says what SignLab is for in one sentence and shows a real recording of it at once. Then it covers the three things you can do: prepare video, train and compare models, and try a model live. It ends with links to How it works and the code, and a short note about who made it. |
| **How it works** | Follows one example from video to landmarks, features, a trained model and the browser. It shows real Studio screens, how each result links back to its data, and why video stays on the device. It marks what works today and what is planned. |
| **Research** | Keeps the current comparison for readers who want evidence. It is linked from How it works and the footer, not the main menu. |

- Keep both main links visible on a phone.
- Do not lead with study scores, model names or accuracy on Overview.
- Keep the waveform, deep teal and mint.

### State the limits

Say **"The current models recognize five signs: Hello, No, Please, Thank you and Yes"** beside the
recording, and again anywhere a score or live result appears. Never suggest general ASL translation or
proven live accuracy. Label generated data and results computed earlier.

### Test it with a new reader

After 30 seconds, ask what SignLab is for, what they saw it do and what the current models can recognize.
Revise the page if they think it translates ASL, or that the recording showed live training or
recognition when it did not.

## What to keep from the current site

| Part | Decision |
| --- | --- |
| Page shell, focus handling, responsive styles and browser tests | Adapt them. Keep the site a separate static build. |
| Old links | `/demo`, `/example`, `/studio` and `/about` go to Overview. `/engineering` goes to How it works. `/research` stays. |
| Hand drawing, landmark demo and Studio tour | Remove them from the site. They stay in Git history. |
| Research page | Keep the chart, calculations, tests, limitations and [pinned export](../reference/public-study-export.md) unchanged. |
| Camera tools and Studio | Keep them independent. The website never imports them. |
| [Earlier release rehearsal](https://github.com/peterbucci/signlab-platform/pull/123) | Reuse its isolation checks, file list and recovery steps. Repeat it for the new site. |

## The recording

[#88](https://github.com/peterbucci/signlab-platform/issues/88) owns the recording. The existing 24-second
review cut spends most of its time comparing study scores, so it needs a new cut that follows the work.

| Part | Show |
| --- | --- |
| 1 | Open an experiment and its dataset |
| 2 | Change what the model reads, such as adding the wrist's path |
| 3 | Choose a model and start training. Follow the job. |
| 4 | Open the finished model and trace it back to its data and settings |

- Use a real Studio build, a clean profile and generated data, and say on screen that the data is
  generated.
- Mark cuts honestly. Never imply that training finished in seconds.
- Make the controls readable on a phone. Add a poster, captions, a transcript and a fallback.
- Check every frame and the file's metadata for private content. Record its revision, source, rights and
  hash.
- A clip of a consenting person signing to the live recognizer could open the video later. It needs
  separate approval, must keep any misses and can never use participant footage.

## Live recognition on the website

**On hold, and not needed to publish the site.** When it is ready, add a secondary **Try with camera**
action beside the recording. Explain the five signs, local processing and download size first, and always
offer Stop.

1. [#77](https://github.com/peterbucci/signlab-platform/issues/77) exports a model and checks that it gives
   the same results in the browser. Start with
   [the research pick](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md),
   Mamba with the image path. Dense + Attention with the hand alone is the fallback. The image path needs new
   preprocessing, because it has 130 channels and the current browser input has 126.
2. [#17](https://github.com/peterbucci/signlab-platform/issues/17) measures speed, missed signs and false
   activations on real devices and new sessions. Set the pass marks first. A new model alone does not fix
   [false activations](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md),
   which come from the detector.
3. [#33](https://github.com/peterbucci/signlab-platform/issues/33) approves the exact files, licenses and
   sharing. Anyone who visits can download the weights.
4. [#127](https://github.com/peterbucci/signlab-platform/issues/127) adds it as a separate, opt-in download.
   Nothing is uploaded or recorded. The site must still work if it fails.

## Steps to publish

| Step | Done when |
| --- | --- |
| 1. [#125](https://github.com/peterbucci/signlab-platform/issues/125) | New desktop and mobile prototypes of this layout are tested with a new reader and approved |
| 2. [#88](https://github.com/peterbucci/signlab-platform/issues/88) | The recording, poster, captions and transcript are cleared |
| 3. [#126](https://github.com/peterbucci/signlab-platform/issues/126) | The site is built with the pages, old links and approved media. It works by keyboard, on a phone and with no private services. |
| 4. [#90](https://github.com/peterbucci/signlab-platform/issues/90) | Privacy, accessibility, offline and rollback checks pass on the exact files |
| 5. [#113](https://github.com/peterbucci/signlab-platform/issues/113) | The build, address, host, rights and recovery plan are approved separately, and the live page is checked |
