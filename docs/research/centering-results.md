# Does correcting wrist centering help on PopSign?

**Dense + Attention improved on all three seeds.** Correct centering gave it 1, 10 and
16 more correct predictions on the same 694 validation clips. TCN and LSTM each
lost accuracy on at least one seed. Keep the three original models in the demo.
The [independent guided replay](#independent-guided-replay) qualified Dense + Attention
v2 seed 42 for an opt-in local browser trial. It scored 41/50, up from 36/50 for the
original Dense model and 35/50 for its matched v1-live fit.

[Study protocol and commands](centering-protocol.md) · [PopSign audit](popsign-dataset.md) · [Issue #66](https://github.com/peterbucci/signlab-platform/issues/66)

## Validation accuracy

Each pair compares fresh fits that differ only in the wrist calculation. The original
flattened-coordinate calculation is v1-live. Version 2 subtracts wrist XYZ from each
hand landmark. Both arms resample first.

| Family | v1-live (%) | v2 (%) | Change (points) | Decision |
| --- | ---: | ---: | ---: | --- |
| Dense + Attention | 95.20 ± 0.30 | 96.49 ± 1.23 | +1.30 ± 1.09 | Passed validation and replay. |
| TCN | 95.92 ± 0.51 | 96.30 ± 0.30 | +0.38 ± 0.79 | Accuracy dropped at seed 43. Lower recall for hello and yes. |
| LSTM | 96.93 ± 0.30 | 95.97 ± 0.52 | -0.96 ± 0.30 | Accuracy fell on all three seeds. Recall fell for four signs. |

The fresh v1-live LSTM had the highest mean accuracy (96.93%). This experiment
asks whether correcting the wrist calculation helps each architecture. It does
not select the highest score across all models.

Values are means ± sample standard deviations across seeds 42, 43 and 44. Changes
use the unrounded paired values. The same eight validation signers appear in every
run, and validation accuracy determined the best epoch. Variation across seeds
describes sensitivity to training randomness. It cannot establish performance on
new signers or live recognition. The provider test partition stayed closed.

### What changed for individual clips?

Each arm shows the correct count out of 694 and its accuracy. A gain means a wrong
answer became correct under v2. A loss means a correct answer became wrong. The
rest stayed correct or stayed wrong. The last column compares v2 with the original
checkpoint for the same family.

| Family | Seed | v1-live | v2 | Points | Gains / losses vs v1 | Gains / losses vs original |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense + Attention | 42 | 659 (94.96%) | 660 (95.10%) | +0.14 | 26 / 25 | 211 / 25 |
| Dense + Attention | 43 | 663 (95.53%) | 673 (96.97%) | +1.44 | 25 / 15 | 211 / 12 |
| Dense + Attention | 44 | 660 (95.10%) | 676 (97.41%) | +2.31 | 29 / 13 | 214 / 12 |
| TCN | 42 | 666 (95.97%) | 669 (96.40%) | +0.43 | 18 / 15 | 261 / 8 |
| TCN | 43 | 669 (96.40%) | 666 (95.97%) | -0.43 | 17 / 20 | 265 / 15 |
| TCN | 44 | 662 (95.39%) | 670 (96.54%) | +1.15 | 25 / 17 | 268 / 14 |
| LSTM | 42 | 671 (96.69%) | 665 (95.82%) | -0.86 | 18 / 24 | 232 / 12 |
| LSTM | 43 | 672 (96.83%) | 663 (95.53%) | -1.30 | 13 / 22 | 227 / 9 |
| LSTM | 44 | 675 (97.26%) | 670 (96.54%) | -0.72 | 13 / 18 | 233 / 8 |

The smallest Dense gain hides a tradeoff. At seed 42, v2 corrected 26 errors
and introduced 25. It recognized 10 fewer examples of “please” even though mean
recall for “please” improved across the three seeds. Its largest mean recall
gain was on “hello” (+3.12 points). For LSTM, “please” was the largest decline
(−3.88 points).

## Per-sign results

Recall measures how often the classifier recognized each sign. Each cell shows
mean ± sample standard deviation in percent, from v1-live to v2.

| Sign | Clips | Dense + Attention | TCN | LSTM |
| --- | ---: | ---: | ---: | ---: |
| Hello | 139 | 93.05 ± 1.10 → 96.16 ± 1.66 | 96.64 ± 0.42 → 94.96 ± 1.90 | 96.40 ± 0.72 → 95.92 ± 0.83 |
| No | 143 | 97.67 ± 1.76 → 98.83 ± 0.40 | 97.44 ± 1.61 → 97.67 ± 1.07 | 96.97 ± 1.07 → 97.90 ± 0.70 |
| Please | 146 | 91.10 ± 2.47 → 91.78 ± 4.17 | 91.32 ± 1.58 → 94.52 ± 1.19 | 94.98 ± 0.40 → 91.10 ± 1.81 |
| Thank you | 132 | 96.72 ± 1.91 → 98.23 ± 1.16 | 97.47 ± 0.44 → 97.73 ± 0.76 | 97.98 ± 1.58 → 97.22 ± 1.58 |
| Yes | 134 | 97.76 ± 0.75 → 97.76 ± 0.75 | 97.01 ± 0.75 → 96.77 ± 2.40 | 98.51 ± 0.75 → 98.01 ± 0.43 |

The next table shows the largest decreases and increases in individual types of
error. Counts sum the three predictions per clip across seeds.

| Family | Fewer errors | More errors |
| --- | --- | --- |
| Dense + Attention | Hello as please (14 → 3) | Please as yes (1 → 6) |
| TCN | Please as thank you (29 → 16) | Hello as thank you (2 → 10) |
| LSTM | No as please (6 → 0) | Please as yes (1 → 17) |

<details>
<summary>Dense + Attention · per-seed confusion and recall</summary>

Rows are true signs. The five sign columns count predictions of that sign. Each cell shows v1-live → v2.

| Seed | Actual | Hello | No | Please | Thank you | Yes | Recall |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | Hello | 129 → 131 | 2 → 0 | 4 → 1 | 1 → 5 | 3 → 2 | 92.81% → 94.24% |
| 42 | No | 3 → 0 | 137 → 142 | 1 → 0 | 1 → 0 | 1 → 1 | 95.80% → 99.30% |
| 42 | Please | 0 → 0 | 1 → 0 | 137 → 127 | 8 → 15 | 0 → 4 | 93.84% → 86.99% |
| 42 | Thank you | 3 → 0 | 0 → 0 | 3 → 2 | 125 → 130 | 1 → 0 | 94.70% → 98.48% |
| 42 | Yes | 1 → 1 | 2 → 3 | 0 → 0 | 0 → 0 | 131 → 130 | 97.76% → 97.01% |
| 43 | Hello | 131 → 135 | 0 → 0 | 7 → 1 | 1 → 1 | 0 → 2 | 94.24% → 97.12% |
| 43 | No | 1 → 0 | 140 → 141 | 0 → 0 | 1 → 0 | 1 → 2 | 97.90% → 98.60% |
| 43 | Please | 3 → 1 | 1 → 0 | 132 → 138 | 10 → 7 | 0 → 0 | 90.41% → 94.52% |
| 43 | Thank you | 2 → 3 | 0 → 0 | 2 → 1 | 128 → 128 | 0 → 0 | 96.97% → 96.97% |
| 43 | Yes | 0 → 1 | 2 → 2 | 0 → 0 | 0 → 0 | 132 → 131 | 98.51% → 97.76% |
| 44 | Hello | 128 → 135 | 5 → 0 | 3 → 1 | 1 → 2 | 2 → 1 | 92.09% → 97.12% |
| 44 | No | 0 → 0 | 142 → 141 | 1 → 1 | 0 → 0 | 0 → 1 | 99.30% → 98.60% |
| 44 | Please | 1 → 0 | 1 → 0 | 130 → 137 | 13 → 7 | 1 → 2 | 89.04% → 93.84% |
| 44 | Thank you | 2 → 0 | 0 → 0 | 0 → 1 | 130 → 131 | 0 → 0 | 98.48% → 99.24% |
| 44 | Yes | 1 → 1 | 3 → 1 | 0 → 0 | 0 → 0 | 130 → 132 | 97.01% → 98.51% |

</details>

<details>
<summary>TCN · per-seed confusion and recall</summary>

Rows are true signs. The five sign columns count predictions of that sign. Each cell shows v1-live → v2.

| Seed | Actual | Hello | No | Please | Thank you | Yes | Recall |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | Hello | 134 → 135 | 1 → 1 | 1 → 0 | 0 → 1 | 3 → 2 | 96.40% → 97.12% |
| 42 | No | 0 → 0 | 142 → 140 | 0 → 1 | 0 → 0 | 1 → 2 | 99.30% → 97.90% |
| 42 | Please | 2 → 0 | 0 → 0 | 132 → 140 | 11 → 3 | 1 → 3 | 90.41% → 95.89% |
| 42 | Thank you | 4 → 3 | 0 → 0 | 0 → 1 | 128 → 128 | 0 → 0 | 96.97% → 96.97% |
| 42 | Yes | 2 → 3 | 2 → 4 | 0 → 0 | 0 → 1 | 130 → 126 | 97.01% → 94.03% |
| 43 | Hello | 135 → 130 | 0 → 1 | 1 → 0 | 1 → 6 | 2 → 2 | 97.12% → 93.53% |
| 43 | No | 2 → 1 | 138 → 138 | 1 → 2 | 1 → 0 | 1 → 2 | 96.50% → 96.50% |
| 43 | Please | 1 → 0 | 0 → 1 | 136 → 137 | 9 → 6 | 0 → 2 | 93.15% → 93.84% |
| 43 | Thank you | 2 → 1 | 0 → 0 | 1 → 2 | 129 → 129 | 0 → 0 | 97.73% → 97.73% |
| 43 | Yes | 1 → 0 | 2 → 2 | 0 → 0 | 0 → 0 | 131 → 132 | 97.76% → 98.51% |
| 44 | Hello | 134 → 131 | 1 → 2 | 2 → 0 | 1 → 3 | 1 → 3 | 96.40% → 94.24% |
| 44 | No | 2 → 0 | 138 → 141 | 1 → 0 | 1 → 0 | 1 → 2 | 96.50% → 98.60% |
| 44 | Please | 3 → 0 | 1 → 0 | 132 → 137 | 9 → 7 | 1 → 2 | 90.41% → 93.84% |
| 44 | Thank you | 2 → 2 | 0 → 0 | 1 → 0 | 129 → 130 | 0 → 0 | 97.73% → 98.48% |
| 44 | Yes | 1 → 0 | 4 → 1 | 0 → 2 | 0 → 0 | 129 → 131 | 96.27% → 97.76% |

</details>

<details>
<summary>LSTM · per-seed confusion and recall</summary>

Rows are true signs. The five sign columns count predictions of that sign. Each cell shows v1-live → v2.

| Seed | Actual | Hello | No | Please | Thank you | Yes | Recall |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | Hello | 135 → 132 | 1 → 0 | 2 → 2 | 1 → 3 | 0 → 2 | 97.12% → 94.96% |
| 42 | No | 0 → 0 | 139 → 141 | 3 → 0 | 1 → 0 | 0 → 2 | 97.20% → 98.60% |
| 42 | Please | 1 → 0 | 1 → 2 | 139 → 131 | 5 → 6 | 0 → 7 | 95.21% → 89.73% |
| 42 | Thank you | 2 → 0 | 1 → 1 | 2 → 1 | 127 → 130 | 0 → 0 | 96.21% → 98.48% |
| 42 | Yes | 2 → 0 | 1 → 2 | 0 → 1 | 0 → 0 | 131 → 131 | 97.76% → 97.76% |
| 43 | Hello | 134 → 134 | 1 → 1 | 2 → 0 | 2 → 2 | 0 → 2 | 96.40% → 96.40% |
| 43 | No | 2 → 0 | 137 → 140 | 1 → 0 | 2 → 0 | 1 → 3 | 95.80% → 97.90% |
| 43 | Please | 1 → 0 | 2 → 1 | 138 → 132 | 4 → 6 | 1 → 7 | 94.52% → 90.41% |
| 43 | Thank you | 1 → 2 | 1 → 2 | 0 → 2 | 130 → 126 | 0 → 0 | 98.48% → 95.45% |
| 43 | Yes | 1 → 0 | 0 → 2 | 0 → 1 | 0 → 0 | 133 → 131 | 99.25% → 97.76% |
| 44 | Hello | 133 → 134 | 0 → 0 | 2 → 1 | 2 → 2 | 2 → 2 | 95.68% → 96.40% |
| 44 | No | 1 → 0 | 140 → 139 | 2 → 0 | 0 → 0 | 0 → 4 | 97.90% → 97.20% |
| 44 | Please | 1 → 0 | 1 → 1 | 139 → 136 | 5 → 6 | 0 → 3 | 95.21% → 93.15% |
| 44 | Thank you | 1 → 0 | 0 → 2 | 0 → 1 | 131 → 129 | 0 → 0 | 99.24% → 97.73% |
| 44 | Yes | 1 → 0 | 1 → 2 | 0 → 0 | 0 → 0 | 132 → 132 | 98.51% → 98.51% |

</details>

## Timing and reliability

Times run from v1-live to v2. Fitting includes epoch validation and writing
checkpoints. Each p95 is the 95th percentile of 694 warmed single-clip Keras CPU
calls. The table averages the three p95 values per arm. Other activity on this
computer may affect the timings. They exclude camera, tracking and segmentation
delays and cannot predict browser speed.

| Family | Training seconds (mean ± SD) | Inference p95 ms (mean ± SD) |
| --- | ---: | ---: |
| Dense + Attention | 15.1 ± 2.2 → 14.6 ± 1.9 | 6.63 ± 0.22 → 6.46 ± 0.14 |
| TCN | 43.3 ± 8.6 → 38.0 ± 16.0 | 12.11 ± 0.81 → 12.28 ± 0.45 |
| LSTM | 63.2 ± 12.8 → 62.7 ± 16.0 | 88.20 ± 12.63 → 90.02 ± 16.72 |

<details>
<summary>Per-seed training and inference times</summary>

| Family | Seed | Best epoch | Training seconds | Inference p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Dense + Attention | 42 | 17 → 13 | 15.1 → 12.9 | 6.79 → 6.31 |
| Dense + Attention | 43 | 26 → 15 | 17.4 → 14.2 | 6.38 → 6.59 |
| Dense + Attention | 44 | 14 → 26 | 12.9 → 16.6 | 6.73 → 6.48 |
| TCN | 42 | 13 → 4 | 38.9 → 23.3 | 11.22 → 12.79 |
| TCN | 43 | 20 → 11 | 53.2 → 35.7 | 12.31 → 12.12 |
| TCN | 44 | 11 → 24 | 37.7 → 55.0 | 12.80 → 11.94 |
| LSTM | 42 | 14 → 8 | 61.5 → 45.1 | 84.34 → 82.71 |
| LSTM | 43 | 12 → 15 | 51.4 → 66.5 | 77.96 → 78.20 |
| LSTM | 44 | 18 → 16 | 76.7 → 76.5 | 102.31 → 109.15 |

</details>

### Recovery and verification

Two interruptions affected seed 43. The first stopped TCN during its first fit
after 14 epochs. The second stopped LSTM just as its second fit began. Each
restart verified completed pairs, regenerated the audit and checked the protocol,
ordered inputs and v2 recipe byte for byte. Both arms of each interrupted pair
were restarted from the declared seed. No partial pair entered the results.

The repeated LSTM v2 fit chose the same epoch (15) and made the same 694
predictions. Across attempts, initial weights differed by up to 2.84 × 10⁻⁷
and saved layer parameters by up to 4.77 × 10⁻⁷. Within each final pair the
two models started from identical tensors, verified by hash. All nine pairs
completed. All 18 checkpoints matched their recorded hashes and reproduced
their validation accuracy after reload. A separate check regenerated both feature
sets from the primary-hand observations and scored the saved models in batches
of 64. All 12,492 predicted labels matched the single-clip results.

The same 18 models also processed a synthetic guided replay with five signs
and both controls. That check verified compatibility only. The run manifests,
per-clip predictions, v2 recipe and checkpoints stay private.

## Inputs and controls

[PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/),
Georgia Institute of Technology and Deaf Professional Arts Network,
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). SignLab applied
automatic quality checks and selected one reliable primary hand per clip.
The checks do not certify that every signer used the intended ASL variant.

| Sign | Train | Held for QC (train) | Validation | Held for QC (validation) |
| --- | ---: | ---: | ---: | ---: |
| Hello | 446 | 106 | 139 | 18 |
| No | 522 | 49 | 143 | 14 |
| Please | 533 | 36 | 146 | 13 |
| Thank you | 467 | 90 | 132 | 20 |
| Yes | 520 | 29 | 134 | 10 |
| **Total** | **2,488** | **310** | **694** | **75** |

Of 3,904 passing clips, 3,182 were in the provider's train and validation
partitions. The other 722 belong to the sealed test partition. All 435 flagged
clips remained outside the selection. No additional clip failed the ten-observation
minimum. Every included clip had some pose data. A qualifying hand track stays
eligible even when pose is missing.

The split kept 31 training signers separate from 8 validation signers. The audit
checked clip IDs, hashes and identical observations before filtering. Original
session and parent recording IDs are unknown. The PopSign development exception
keeps all clips from a signer together and leaves session IDs null. This prevents
signer overlap but cannot measure changes across sessions for one person.

The inputs were 30 frames of primary-hand XYZ and velocity, 126 values per frame.
Each pair shared the ordered split, initialization, batch size of 32, Adam learning
rate of 0.0003, 30-epoch limit and patience of eight epochs. The earliest epoch
with maximum validation accuracy won. Refit the saved v2 recipe on matched clips
for #76 if adding other landmarks changes coverage.

The Windows CPU run used Python 3.12.14, TensorFlow 2.21.0 and NumPy 2.5.2.
Keras 3.15.1 and Pydantic 2.13.4 differed from the worker lockfile. Batch metrics
were weighted by example count. Results can vary across environments.

## Historical reference

The original ONNX exports used the same 694 v1-live validation tracks with ONNX
Runtime 1.29.0 on CPU. They used different training data and preprocessing order.
The gap from the fresh fits cannot be attributed to centering alone.

| Original | Correct | Accuracy | Hello recall | No recall | Please recall | Thank you recall | Yes recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense + Attention | 474 | 68.30% | 84.89% | 70.63% | 71.23% | 34.85% | 78.36% |
| TCN | 416 | 59.94% | 87.77% | 67.83% | 60.96% | 21.97% | 58.96% |
| LSTM | 445 | 64.12% | 76.98% | 76.22% | 59.59% | 43.94% | 62.69% |

## Independent guided replay

**Recommend Dense + Attention v2, seed 42, for an opt-in local browser trial
under [#67](https://github.com/peterbucci/signlab-platform/issues/67).** It
recognized 41 of 50 signs (82%). The original Dense model recognized 36 (72%).
The fresh Dense v1-live model with matched initialization recognized 35 (70%).
Only the comparison between the two fresh fits isolates the wrist calculation.

### Why this checkpoint?

The [selection rule](centering-protocol.md#read-the-private-results) required a positive
mean validation gain, no losing seed and no decrease in mean recall for any sign.
Only Dense passed. On a separate guided session, every Dense seed needed at
least as many gains as losses against **both** baselines, with no increase in
misses, extras or either control count. All three passed, including a tie against
the original at seed 43. Seed 42 was chosen before training.

TCN v2 had the best individual replay score (44/50 at seed 44). Its validation
accuracy fell at seed 43, and its mean validation recall fell for “hello” and
“yes”. LSTM lost validation accuracy at every seed. Neither qualifies under the
declared rule. A single session cannot establish a ranking for other signers.

### Sign accuracy on the same 50 prompts

Fresh fits show mean ± sample standard deviation across the three training seeds
in percent. Changes are paired v2 minus v1-live. Each original is a single fixed
checkpoint. Each prompt contributes one first decision, including a miss as an
incorrect result. The ten controls are separate.

| Family | Original | v1-live (%) | v2 (%) | Change (points) |
| --- | ---: | ---: | ---: | ---: |
| Dense + Attention | 72% | 66.7 ± 3.1 | 78.7 ± 5.8 | +12.0 ± 4.0 |
| TCN | 64% | 80.0 ± 2.0 | 86.0 ± 2.0 | +6.0 ± 3.5 |
| LSTM | 62% | 74.7 ± 6.1 | 84.0 ± 2.0 | +9.3 ± 7.6 |

The next table shows correct counts out of 50. The last two columns give **gains
/ losses** for v2 against each baseline. A gain changes an incorrect answer to
a correct one, and a loss does the reverse.

| Family | Seed | Original | v1-live | v2 | vs v1-live | vs original |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense + Attention | 42 | 36 | 35 | 41 | 10 / 4 | 8 / 3 |
| Dense + Attention | 43 | 36 | 32 | 36 | 4 / 0 | 9 / 9 |
| Dense + Attention | 44 | 36 | 33 | 41 | 10 / 2 | 9 / 4 |
| TCN | 42 | 32 | 41 | 42 | 4 / 3 | 11 / 1 |
| TCN | 43 | 32 | 39 | 43 | 4 / 0 | 11 / 0 |
| TCN | 44 | 32 | 40 | 44 | 4 / 0 | 13 / 1 |
| LSTM | 42 | 31 | 40 | 42 | 3 / 1 | 11 / 0 |
| LSTM | 43 | 31 | 34 | 43 | 10 / 1 | 12 / 0 |
| LSTM | 44 | 31 | 38 | 41 | 4 / 1 | 12 / 2 |

### Dense seed 42 by sign

Each sign had ten prompts. The candidate improved most over the original on
“yes”. Its three “hello” errors were all “thank you”. Check that confusion during
the local trial. Against the fresh v1-live fit, the largest gain was on
“thank you” (+5), while “no” lost one correct answer.

| Sign | Original | v1-live | v2 |
| --- | ---: | ---: | ---: |
| Hello | 10 | 6 | 7 |
| No | 7 | 10 | 9 |
| Please | 8 | 8 | 8 |
| Thank you | 7 | 2 | 7 |
| Yes | 4 | 9 | 10 |

<details>
<summary>All paired per-sign counts</summary>

Each cell gives original / v1-live / v2 correct out of ten.

| Family | Seed | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense + Attention | 42 | 10 / 6 / 7 | 7 / 10 / 9 | 8 / 8 / 8 | 7 / 2 / 7 | 4 / 9 / 10 |
| Dense + Attention | 43 | 10 / 0 / 2 | 7 / 7 / 8 | 8 / 8 / 8 | 7 / 7 / 8 | 4 / 10 / 10 |
| Dense + Attention | 44 | 10 / 0 / 7 | 7 / 7 / 8 | 8 / 8 / 8 | 7 / 8 / 8 | 4 / 10 / 10 |
| TCN | 42 | 4 / 7 / 10 | 8 / 8 / 9 | 8 / 8 / 8 | 7 / 8 / 7 | 5 / 10 / 8 |
| TCN | 43 | 4 / 7 / 9 | 8 / 7 / 9 | 8 / 8 / 8 | 7 / 7 / 7 | 5 / 10 / 10 |
| TCN | 44 | 4 / 7 / 10 | 8 / 8 / 9 | 8 / 8 / 8 | 7 / 7 / 7 | 5 / 10 / 10 |
| LSTM | 42 | 5 / 7 / 10 | 8 / 8 / 8 | 8 / 8 / 8 | 7 / 7 / 7 | 3 / 10 / 9 |
| LSTM | 43 | 5 / 1 / 10 | 8 / 7 / 8 | 8 / 8 / 8 | 7 / 8 / 7 | 3 / 10 / 10 |
| LSTM | 44 | 5 / 6 / 9 | 8 / 7 / 7 | 8 / 8 / 8 | 7 / 7 / 7 | 3 / 10 / 10 |

</details>

### Detection and controls

All 21 models saw the same 61 visible clips. The detector supplied 49 first
predictions on sign prompts, three extra predictions and nine control activations.
One “please” prompt had camera samples but no tracked hand. It remained a miss.
There was one extra prediction on “no” and two on “thank you”.

| Control | Prompts | Prompts with an activation | Total activations |
| --- | ---: | ---: | ---: |
| Rest | 5 | 0 | 0 |
| Unrelated movement | 5 | 5 | 9 |

The classifier always assigns a sign to an eligible clip. Fixed clip boundaries
therefore make these counts identical across models. The results show that normal
movement can still trigger predictions. Changing centering alone cannot reject
those clips.

<details>
<summary>Inference latency by model and seed</summary>

Median / p95 milliseconds per clip over 61 clips. The three original ONNX models
ran in browser WebAssembly. The 18 fresh models ran in Keras on the CPU. The
original measurements repeat because the reference is fixed per family. These
timings exclude the detector and cannot predict how the candidate will perform
in the browser.

| Family | Seed | Original (WASM) | v1-live (Keras) | v2 (Keras) |
| --- | ---: | ---: | ---: | ---: |
| Dense + Attention | 42 | 0.30 / 0.40 | 6.25 / 11.18 | 5.44 / 6.63 |
| Dense + Attention | 43 | 0.30 / 0.40 | 5.41 / 6.75 | 5.59 / 6.35 |
| Dense + Attention | 44 | 0.30 / 0.40 | 5.46 / 6.42 | 5.56 / 6.42 |
| TCN | 42 | 0.50 / 0.70 | 10.13 / 15.56 | 13.67 / 17.83 |
| TCN | 43 | 0.50 / 0.70 | 10.74 / 13.78 | 11.22 / 14.42 |
| TCN | 44 | 0.50 / 0.70 | 9.79 / 12.66 | 10.72 / 24.11 |
| LSTM | 42 | 0.60 / 0.70 | 72.76 / 107.03 | 76.17 / 104.32 |
| LSTM | 43 | 0.60 / 0.70 | 75.13 / 92.94 | 73.63 / 84.75 |
| LSTM | 44 | 0.60 / 0.70 | 71.61 / 84.48 | 74.13 / 86.55 |

</details>

### Review and reproduction

One independent signer supplied one fresh guided session for development.
The session had no prior use in detector tuning. The signer was separate from
the PopSign contributors. The accuracy, analysis and diagnostic exports agreed
on the original outcomes. All 60 prompts contained camera samples. No prompt
was missing, truncated or excluded. No replay input exactly duplicated another
input, any of the 3,182 training and validation tracks or the 121 distinct
inputs checked from two earlier guided tests.

The [#64 replay procedure](centering-protocol.md#replay-a-completed-validation-study)
used the original `signlab-desktop-detection/1` boundaries and preserved
frame membership. The pinned original models reproduced the recorded labels
and scores within tolerance. The worker verified the frozen study, review
and 18 saved checkpoints before inference. A separate batch calculation
agreed on all nine pairs' counts, confusion matrices and gains and losses.
The aggregate analysis export had no manually reviewed boundary pairs.
This comparison scored the original automatic boundaries.

Keep the original demo default. See the [local browser comparison](browser-candidate.md)
for ONNX parity, timing and the decision under #67. Human boundary review, a matched tracker
comparison and release qualification remain separate. The provider test
partition stayed closed.
