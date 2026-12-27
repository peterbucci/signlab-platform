# Portfolio design review · 22 December 2026

**Hold publication.** The owner has reopened the public design. Keep the [Version 2 record](product-design.md), #86, #89 and #109 as completed work. The review prototypes and their footage are private. The [earlier release rehearsal](https://github.com/peterbucci/signlab-platform/pull/123) remains unmerged. Its inventory and release recommendation apply only to the earlier candidate.

## What a visitor should understand in 30 seconds

The current six links give a drawing, a simulated tour and measured results similar weight. A recruiter can finish the demonstration without seeing any software perform the claimed work. It also takes several pages to connect the five-sign problem to the strongest finding.

Use one short scrolling Overview and two linked pages. This gives the experiment its own shareable address and leaves detailed engineering decisions out of the first screen. Retain the waveform, deep teal and mint. Put the title and a readable recording poster in view immediately. Keep all three links visible on a phone.

1. **Overview** identifies Peter Bucci's work on five isolated ASL signs. Show a genuine recording with user-controlled playback and a transcript. Then compare hand-only and image-path scores on the same clips. Adding the wrist path improved mean development accuracy by 1.15–1.59 percentage points. Changing classifiers on a fixed input moved it by at most 0.72 points. Offer paths to explore the results and inspect the implementation.
2. **Research** lets readers hold either model or input constant. Show three values with text equivalents, cohort and scale, then seed counts, variation, sizes and timings. Explain the 693 versus 694 denominators, missing shoulder reference, shared fits, signer sensitivity and checkpoint selection. Separate the 464 historical records, development results, unavailable independent evaluation and unknown live performance of these fits. Keep source attribution and links to the [protocol](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-protocol.md) and [results](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md).
3. **Engineering** uses a real feature editor still. Walk through extraction, feature order, training, comparison and the local browser workers. Identify what runs via Python commands, what Studio already exposes and what remains planned. Show the private service boundary, performance tradeoffs and [export verification](../reference/public-study-export.md).

Test with a first-time reader before approval. After 30 seconds ask what the tool recognizes, what action they saw and what the score measures. A claim of general ASL translation, live accuracy or training during playback is a reason to revise.

## What survives

| Area | Decision for implementation after approval |
| --- | --- |
| Public shell in `apps/demo/src/public` | Adapt VisitorApp, Links, focus handling, responsive styles and existing browser tests. Keep the static build separate. Route old Demo and Example links to the recording, Studio to Engineering and About to the author context. Preserve Research links. |
| Illustration and tour | Retire HandDiagram, LandmarkDemo and StudioTour from the visitor experience. Keep their history. Omit the old #88 prediction explorer from this release. |
| #89 | Reuse Research, StudyChart, study calculations and tests. Keep the pinned exporter and versioned JSON unchanged. Validate the nine combinations, both cohorts, seeds and CPU context against that export. Keep private raw records and diagnostics outside the build. |
| #83–85 and local recognition | Keep the tested camera lifecycle, inference, tracking, replay, feature editor and results interfaces independent. Never import the private application into the website. |
| #90 and PR #123 | Retain isolation, failure fixtures, allowlisting, hashes and recovery procedures. Review the media allowlist individually, regenerate the inventory and rehearse again. |

## Recording plan for #88

The silent 24-second review cut uses the actual Studio build at `688586a2a15f31df9ee9faef16d257922f00e633`. Browser automation operated the real controls. A visible pointer follows those movements. The figures were already computed. This shows a working research tool and provides no evidence of live inference.

| Time | Picture and text equivalent |
| --- | --- |
| 0–6 s | Change the hand plan to image path. Show 30 frames, 126 original channels and four extra motion channels. Explain the additional validity input separately. |
| 6–12 s | Open saved results and compare Mamba with hand-only and image-path features on matched development clips. |
| 12–19 s | Compare the tied shoulder result. Switch to the full cohort and show the cost of a missing shoulder reference. |
| 19–24 s | Return to matched clips. Explain why image path is a candidate and why live performance still needs testing. |

For the release cut, use a clean local profile with aggregate screens only. Increase UI scale or crop to each control for phone legibility. Keep elapsed time honest, document cuts and review every frame and metadata field for private content. Provide a poster, timed descriptions, captions, transcript and a meaningful fallback. Record revision, provenance, rights, hashes and owner approval for each file. Keep review files outside the repository and publication pipeline.

If separately authorized, open with a short uninterrupted capture of a consenting demonstrator signing and the actual local recognizer responding. Preserve the prompt, timing, corrections and misses. Name the exact model and separate it from the study. Never reuse participant clips. The Studio recording can stand alone without this additional footage.

## Optional recognition decision

**Hold public recognition.** Test Mamba image first against the Dense hand baseline. The shoulder variant tied Mamba image but adds pose tracking and missed a clip. The image variant's margin over CNN + Transformer amounts to two correct predictions in 2,079 attempts and can reverse under signer omission.

| #100 model and input | Matched mean | Parameters | Largest Keras file | Warm median / p95 |
| --- | ---: | ---: | ---: | ---: |
| Mamba image | 97.79% | 24,197 | 366 KiB | 11.64 / 15.11 ms |
| CNN + Transformer image | 97.69% | 59,141 | 816 KiB | 10.02 / 14.38 ms |
| Dense + Attention image | 97.07% | 34,694 | 461 KiB | 5.83 / 8.38 ms |
| Dense + Attention hand | 95.91% | 34,054 | 454 KiB | 5.62 / 6.74 ms |

These are development comparisons. Files include optimizer state. Timings exclude tracking, preprocessing, browser execution and gesture detection. Keep the [reviewed shortlist](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md) for #77. Dense hand is the fallback if Mamba export or runtime cost fails. Dense image and CNN + Transformer provide context only. Measure real browser bytes and latency before choosing.

Existing pinned ONNX graphs for Dense (137,548 bytes), TCN (794,083) and LSTM (1,056,800) use the legacy input contract. Keep #459 as the local default. The separate [Dense v2 trial](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md) reproduced top labels on 61 clips, with 41/50 first guesses correct versus 36/50 for the original. Hello regressed from ten to seven. Both had nine false activations across five ordinary movement prompts in one reused signer session. Changing the classifier alone cannot fix that detector.

1. [#77](https://github.com/peterbucci/signlab-platform/issues/77) must verify export operators, ONNX Runtime Web compatibility, label order and numerical parity against the exact reference. Compare frame selection, centering, velocities, [normalization and validity](https://github.com/peterbucci/signlab-research/blob/main/studies/landmarks-protocol.md). Image path has 130 raw channels and 131 model inputs per frame. The 30 × 126 path cannot accept it unchanged.
2. [#17](https://github.com/peterbucci/signlab-platform/issues/17) must measure cold transfer and startup, memory, frame loss, latency tails, event recall, false triggers and per-sign regressions on representative devices and fresh sessions. Define acceptance criteria before testing. Keep independent evaluation separate.
3. [#33](https://github.com/peterbucci/signlab-platform/issues/33) requires explicit approval of the exact weights, tracker, runtime, labels, detector and policy with provenance, hashes, licenses and distribution scope. The [dataset attribution](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md) alone supplies no release approval. Downloading weights exposes a copy.
4. [#127](https://github.com/peterbucci/signlab-platform/issues/127) follows #126 and those approvals. Offer one separately loaded, HTTPS, on-device experience only after informed opt-in. No upload or recording. Verify denial, unsupported devices, corruption, interrupted updates, cleanup and independent rollback. Keep the recording usable through all failures.

When eligible, add a secondary **Try with camera** action beside the video. Explain the five supported signs, local processing, download and limits before activation. Always offer Stop and Return to video. Keep this entry absent during the hold.

## Publication sequence

| Order | Acceptance required to advance |
| --- | --- |
| 1 · [#125](https://github.com/peterbucci/signlab-platform/issues/125) | Review desktop and mobile prototypes, recording, evidence and first-time comprehension. Record the owner's exact design decision before any production work. |
| 2 · [#88](https://github.com/peterbucci/signlab-platform/issues/88) | Clear the final recording, text alternatives, poster and still. |
| 3 · [#126](https://github.com/peterbucci/signlab-platform/issues/126) | Integrate three destinations, old links, approved media and #89 evidence. Maintain keyboard access, reflow and an independent camera-free build. |
| 4 · [#90](https://github.com/peterbucci/signlab-platform/issues/90) | Repeat accessibility, privacy, network isolation, HTTPS, seeking, caching, direct navigation and rollback checks on the exact artifact with private services stopped. Reconcile every byte with the reviewed inventory. |
| 5 · [#113](https://github.com/peterbucci/signlab-platform/issues/113) | Hold until separate owner approval of the exact build, URL, host, rights and recovery plan. Verify the public URL before adding it to the portfolio. |

Studio development proceeds independently. Neither the integrated training pipeline nor optional recognition blocks a camera-free release.
