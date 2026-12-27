# Should a different architecture replace Dense + Attention?

**Keep Dense + Attention for [#76](https://github.com/peterbucci/signlab-platform/issues/76).**
Mamba had the highest mean accuracy at 96.54%, followed by Dense at 96.49%.
That difference amounts to **one more correct answer** across three runs of 694 clips.
Mamba corrected 51 Dense errors but introduced 50. It won seed 42 by ten clips,
then trailed by seven and two. Omitting one validation signer could reverse the result.
No challenger cleared the [predefined replacement thresholds](classifiers-protocol.md#frozen-comparison).

**Freeze these configurations for the next studies.**

| Study | Presets | Reason |
| --- | --- | --- |
| [#76](https://github.com/peterbucci/signlab-platform/issues/76) | `dense-459-v1` | Refit this reference on matched clips to isolate the value of additional landmarks. |
| [#100](https://github.com/peterbucci/signlab-platform/issues/100) | `dense-459-v1`, `mamba-v1`, `cnn-transformer-v1` | Mamba led by one prediction. CNN + Transformer tied TCN at 2,004 correct and used fewer trainable parameters, 58,181 versus 198,021. |

Mamba is worth keeping in the comparison. It used about 30% fewer trainable parameters
than Dense and improved recall for **Please** from 91.78% to 94.75%. It lost some recall
on each of the other four signs. Its median CPU inference took 16.31 ms versus 11.00 ms
for Dense. The [archive's `mamba` entry](../reference/classifiers.md) is a Dense + Attention
model. These results use the new selective state space implementation.

All models used the same [corrected single-hand input](../reference/feature-plans.md). The
[study protocol](classifiers-protocol.md) gives the commands, exclusion counts,
split limitations and decision rules. No provider test clips or qualification data
entered the comparison. Browser models and their default remain unchanged.

## Validation on 694 isolated clips

| Model | Mean ± SD (%) | Change ± SD (points) | Seed wins | Omit one signer (points) | Recall limit met |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mamba | 96.54 ± 0.58 | +0.05 ± 1.26 | 1 | -0.49 to +0.49 | Yes |
| Dense + Attention | 96.49 ± 1.23 | 0.00 ± 0.00 | 0 | 0.00 to 0.00 | Yes |
| TCN | 96.25 ± 0.29 | -0.24 ± 1.21 | 1 | -0.76 to +0.38 | Yes |
| CNN + Transformer | 96.25 ± 0.63 | -0.24 ± 0.65 | 1 | -0.77 to +0.11 | Yes |
| Transformer | 96.21 ± 0.82 | -0.29 ± 1.01 | 2 | -0.72 to +0.27 | Yes |
| LSTM | 95.97 ± 0.52 | -0.53 ± 1.12 | 1 | -1.10 to +0.17 | Yes |
| GRU | 94.38 ± 0.29 | -2.11 ± 1.46 | 0 | -2.53 to -1.56 | No |

The comparison pairs each seed with the same seed of freshly trained Dense + Attention.
Sample standard deviations describe variation across three initializations. The final sensitivity
check removes each validation signer in turn and recomputes the paired accuracy difference
without refitting. The range describes the influence of those eight signers. It did not enter
the decision. These estimates use the same validation set for stopping and model comparison.
They cannot establish accuracy on unseen signers or in a live camera session.

### Recall by sign (%)

| Model | Hello (139) | No (143) | Please (146) | Thank you (132) | Yes (134) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mamba | 95.20 | 97.90 | 94.75 | 97.47 | 97.51 |
| Dense + Attention | 96.16 | 98.83 | 91.78 | 98.23 | 97.76 |
| TCN | 95.20 | 97.67 | 94.52 | 97.47 | 96.52 |
| CNN + Transformer | 94.72 | 98.37 | 93.15 | 97.98 | 97.26 |
| Transformer | 94.48 | 96.97 | 94.06 | 96.72 | 99.00 |
| LSTM | 95.92 | 97.90 | 91.10 | 97.22 | 98.01 |
| GRU | 94.24 | 95.80 | 87.44 | 96.97 | 98.01 |

The header gives the number of distinct validation clips. Each row averages recall over the
three seeds. The recall limit permits a decrease of at most two percentage points per sign.

### Matched predictions

A gain corrects a Dense error. A loss changes a correct Dense answer to an error. Each cell
shows the number correct out of 694, then gains and losses for that seed.

| Model | Seed 42 | Seed 43 | Seed 44 |
| --- | ---: | ---: | ---: |
| Mamba | 670 (+25 / −15) | 666 (+13 / −20) | 674 (+13 / −15) |
| Dense + Attention | 660 (+0 / −0) | 673 (+0 / −0) | 676 (+0 / −0) |
| TCN | 668 (+23 / −15) | 666 (+10 / −17) | 670 (+9 / −15) |
| CNN + Transformer | 663 (+22 / −19) | 671 (+13 / −15) | 670 (+6 / −12) |
| Transformer | 663 (+23 / −20) | 674 (+14 / −13) | 666 (+8 / −18) |
| LSTM | 665 (+19 / −14) | 663 (+9 / −19) | 670 (+10 / −16) |
| GRU | 657 (+19 / −22) | 653 (+9 / −29) | 655 (+8 / −29) |

<details>
<summary>Confusion matrices for all seven models</summary>

Rows are true signs and columns are predictions. Counts pool three predictions per clip,
so each matrix has 2,082 entries for the same 694 clips.

**Mamba**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 397 | 1 | 3 | 9 | 7 |
| No | 0 | 420 | 2 | 0 | 7 |
| Please | 0 | 2 | 415 | 16 | 5 |
| Thank you | 4 | 0 | 5 | 386 | 1 |
| Yes | 3 | 3 | 3 | 1 | 392 |

**Dense + Attention**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 401 | 0 | 3 | 8 | 5 |
| No | 0 | 424 | 1 | 0 | 4 |
| Please | 1 | 0 | 402 | 29 | 6 |
| Thank you | 3 | 0 | 4 | 389 | 0 |
| Yes | 3 | 6 | 0 | 0 | 393 |

**TCN**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 397 | 3 | 0 | 10 | 7 |
| No | 1 | 419 | 3 | 0 | 6 |
| Please | 0 | 1 | 414 | 16 | 7 |
| Thank you | 6 | 0 | 4 | 386 | 0 |
| Yes | 4 | 8 | 1 | 1 | 388 |

**CNN + Transformer**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 395 | 4 | 6 | 10 | 2 |
| No | 0 | 422 | 1 | 0 | 6 |
| Please | 1 | 1 | 408 | 20 | 8 |
| Thank you | 3 | 0 | 4 | 388 | 1 |
| Yes | 3 | 7 | 1 | 0 | 391 |

**Transformer**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 394 | 2 | 6 | 9 | 6 |
| No | 0 | 416 | 2 | 0 | 11 |
| Please | 2 | 2 | 412 | 14 | 8 |
| Thank you | 2 | 2 | 9 | 383 | 0 |
| Yes | 0 | 2 | 1 | 1 | 398 |

**LSTM**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 400 | 1 | 3 | 7 | 6 |
| No | 0 | 420 | 0 | 0 | 9 |
| Please | 0 | 4 | 399 | 18 | 17 |
| Thank you | 2 | 5 | 4 | 385 | 0 |
| Yes | 0 | 6 | 2 | 0 | 394 |

**GRU**

| True sign | Hello | No | Please | Thank you | Yes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 393 | 7 | 3 | 6 | 8 |
| No | 1 | 411 | 2 | 0 | 15 |
| Please | 3 | 0 | 383 | 36 | 16 |
| Thank you | 6 | 0 | 6 | 384 | 0 |
| Yes | 3 | 5 | 0 | 0 | 394 |

</details>

## Compute on one CPU

All 21 fresh fits finished. No family was unavailable and no attempt failed or timed out.
The jobs used 469 epochs, 20.7 minutes in the training loop, 47.1 CPU minutes and 38.6 minutes
of combined wall time. Totals exclude shared input verification and the separate guided replay.

| Model | Trainable | Keras (KiB) | Fit (s) | CPU (s) | Wall (s) | Peak (MiB) | Median / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Mamba | 23,957 | 364 | 263.3 | 432.1 | 348.2 | 456 | 16.31 / 31.47 |
| Dense + Attention | 34,054 | 454 | 109.1 | 193.7 | 175.5 | 406 | 11.00 / 17.78 |
| TCN | 198,021 | 2401 | 223.3 | 431.2 | 310.2 | 432 | 18.20 / 34.42 |
| CNN + Transformer | 58,181 | 805 | 125.3 | 216.9 | 194.4 | 438 | 17.73 / 27.29 |
| Transformer | 42,053 | 616 | 95.3 | 173.5 | 166.8 | 434 | 14.59 / 26.08 |
| LSTM | 262,918 | 3133 | 315.7 | 920.2 | 714.6 | 469 | 186.27 / 270.77 |
| GRU | 64,997 | 790 | 113.0 | 458.4 | 404.7 | 409 | 127.37 / 187.40 |

Measurements used an Intel Core i9-14900HX on Windows x64 with Python 3.12.14,
TensorFlow 2.21.0, Keras 3.13.2 and NumPy 2.5.2. Each job had two intra-op threads
and one inter-op thread. Timings reflect a shared development machine.

- Keras size includes optimizer state in the saved checkpoint. Fit time includes validation
  and checkpoint writes. The time columns sum all three seeds. Wall time includes process
  startup, reload and scoring. CPU time sums process work across threads.
- Peak memory is the largest child process working set across seeds, including TensorFlow
  and the feature arrays. The parent process is excluded.
- Latency measures a warmed, single-clip Keras call through output materialization.
  The median and nearest-rank p95 pool 2,082 calls per model. Landmark extraction,
  preprocessing, live detection and browser inference are outside this measurement.

<details>
<summary>Selected epoch and total epochs by seed</summary>

| Model | Seed 42 | Seed 43 | Seed 44 |
| --- | ---: | ---: | ---: |
| Mamba | 19 / 27 | 15 / 23 | 26 / 30 |
| Dense + Attention | 13 / 21 | 15 / 23 | 26 / 30 |
| TCN | 4 / 12 | 11 / 19 | 25 / 30 |
| CNN + Transformer | 14 / 22 | 11 / 19 | 12 / 20 |
| Transformer | 4 / 12 | 9 / 17 | 11 / 19 |
| LSTM | 8 / 16 | 15 / 23 | 16 / 24 |
| GRU | 21 / 29 | 15 / 23 | 27 / 30 |

</details>

## Guided replay after selection

Mamba averaged 86.67% correct, ahead of Dense at 78.67% on this session. The same
50 sign prompts repeat across seeds, so the comparison describes a single person's
recordings. These scores did not affect the reference or shortlist.

The previously inspected [#66 session](centering-results.md#independent-guided-replay)
contains ten prompts per sign from a single signer, plus five idle and five movement controls.
Each column of counts lists seeds 42, 43 and 44 in that order. Only the first guess counts.

| Model | Correct out of 50 | Wrong | Mean correct (%) |
| --- | ---: | ---: | ---: |
| Mamba | 43 / 47 / 40 | 6 / 2 / 9 | 86.67 |
| Dense + Attention | 41 / 36 / 41 | 8 / 13 / 8 | 78.67 |
| TCN | 42 / 43 / 44 | 7 / 6 / 5 | 86.00 |
| CNN + Transformer | 44 / 40 / 39 | 5 / 9 / 10 | 82.00 |
| Transformer | 43 / 38 / 38 | 6 / 11 / 11 | 79.33 |
| LSTM | 42 / 43 / 41 | 7 / 6 / 8 | 84.00 |
| GRU | 38 / 41 / 39 | 11 / 8 / 10 | 78.67 |

The detector produced 61 clips each time. All runs shared one missed sign prompt and
three extra guesses on sign prompts. Idle controls produced no activations. Movement
produced nine activations across all five prompts. Replacing the classifier alone cannot
recover a missing clip or prevent the detector from emitting those extra clips. This replay
uses fixed boundaries and cannot qualify a model for live use.

## Export and row-order checks

These come from [`verify-architectures`](../how-to/train-with-the-worker.md#verify-all-seven-architectures)
on synthetic data. The scores cannot rank the models.

Maximum absolute differences in predicted probabilities from the locked CPU run are shown
below. The order probe reverses the 30 feature rows after extraction. It uses a 0.00001
threshold to distinguish rounding from a response to this particular permutation.

| Preset | CPU step | Keras reload error | CPU SavedModel error | Reversed rows | New browser export |
| --- | --- | ---: | ---: | ---: | --- |
| Dense + Attention | Pass | 0 | 2.98e-8 | 5.96e-8 | Offline only |
| Causal TCN | Pass | 0 | 8.94e-8 | 0.351 | Offline only |
| LSTM | Pass | 0 | 0 | 0.0218 | Offline only |
| 1D CNN + Transformer | Pass | 0 | 5.96e-8 | 0.0872 | Offline only |
| Transformer | Pass | 0 | 5.96e-8 | 0.0279 | Offline only |
| Mamba | Pass | 0 | 2.98e-8 | 0.00434 | Offline only |
| GRU | Pass | 0 | 0 | 0.268 | Offline only |

Keras reload requires absolute error at most 0.000001. The [SavedModel check](../../services/worker/src/signlab_worker/training/export_check.py)
requires finite normalized probabilities, an identical winning class and absolute error at most
0.00001 after loading the CPU serving signature. A fresh Python process loading a Mamba Keras
file must first import `signlab_worker.training.selective` to register the custom layer.
The SavedModel serving signature needs no custom Python layer. Existing desktop ONNX exports
and the [reviewed Dense browser candidate](browser-candidate.md) retain their own checks.
New browser trials belong to [#77](https://github.com/peterbucci/signlab-platform/issues/77).

## Reproduction identifiers

The local study used the implementation merged in [#103](https://github.com/peterbucci/signlab-platform/pull/103)
and the [#99 comparison worker](../../services/worker/src/signlab_worker/comparison).
The following SHA-256 digests identify the study inputs and settings. They contain no
individual clip identifiers or predictions.

| Item | SHA-256 |
| --- | --- |
| Reviewed source manifest | `9dc9228632ecd7d18e36588bf53471d47f77077ddc78022c4e4088ce933ce00c` |
| #25 split receipt | `12f1fbd5240680990977a5216d813dc14d8d09c8f748a287878f17802d357eb5` |
| Ordered eligible rows | `5db47507976c1c50efb4530d61938d6e5e5c85a2b3dc92be1d1770c97791d777` |
| #24 plan A | `dca1eabfbc04eaeb83cdac218b8a984cb948f634f49e1587c185147fff3d4148` |
| Cache version | `7502da377a2293c707005e6deac0393796abc021d7099d473920878d235b4009` |
| Feature bytes | `d0776cc1e5f28a2b05f35b2e6b7c660e31d7e47cee5116a237d7433be05f42aa` |
| Guided detector | `9199d364e77b91c99b585df0a9a0c8fef3fffb0c5a0e7eb410471442435702b4` |
| Training source | `db3d8ea08c481214a099e705febb9c6143a502e7a9a2a70940bad5a33d63cc2e` |
| Frozen protocol | `c244405fa8c74871ef21eadcf329e704a427fe38ea9ee3c58907a0a8a51d0732` |
