# Desktop hand features

Both versions turn one hand into 30 × 126 float32 values. Each model names the exact version it needs. A
change to the calculation needs a new version.

| Plan | Wrist subtraction | Used for |
| --- | --- | --- |
| [v1](desktop-pos-vel-30-v1.json) | The historical blockwise method, twice | The original Dense + Attention 459, TCN 439 and LSTM 417 |
| [v2](desktop-pos-vel-30-v2.json) | The wrist once, matching X, Y and Z for every joint | New training and the [retrained Dense model](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md) |

V1 mixes up the axes when it subtracts the wrist, so moving the whole hand could change its apparent shape.
It is kept because the original models were built with it. **Never use v2 features with the old weights, or
apply v2 to saved v1 features.** Rebuild from raw observations.

## Processing order

1. Take one unmirrored hand in capture order, with at least 10 observed frames of 21 XYZ points as float32.
   Leave out frames without a hand, and never pad a short gesture.
2. Interpolate each of the 63 columns at 30 evenly spaced indices, including both ends. Round indices to
   float32, interpolate in double precision and store float32.
3. In v2, subtract landmark 0 from every point, then divide by the length of the landmark 9 vector, with a
   minimum of 0.000001. V1 uses the historical method and the same minimum.
4. Average each position over three frames, repeating the endpoint at each edge. Add 63 velocities from
   central differences, one-sided at the ends.
5. Standardize each of the 126 channels within the clip. Subtract the mean and divide by the population
   standard deviation plus 0.000001. Keep row-major float32 order.

## Use it

- **Python:** `preprocess_desktop(observations, version="v2")` in the
  [worker](../../../services/worker/src/signlab_worker/desktop_preprocessing.py), with shape `(N, 21, 3)`
- **Browser:** `preprocessDesktop(frames, "v2")` in the
  [demo](../../../apps/demo/src/inference/desktopPreprocessing.ts), with timestamped frames

Both test suites check their output against [frozen SHA-256 values](feature-goldens.json) for 10, 30 and 43
synthetic observations. The v1 values came from the original live pipeline with NumPy 2.2.2. A match shows the features agree, not that recognition is accurate. To run them, use
`npm test -- desktopPreprocessing` in `apps/demo` and the
[worker checks](../../../docs/how-to/run-checks.md#python-packages).
