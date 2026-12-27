# SignLab Platform

A research workspace for five-gesture recognition, with a browser demo that processes video on the user's device. The conversion separates research jobs from the live camera loop so a slow training run cannot queue webcam requests.

**Available now** · [A camera-free example and local recognition tools](apps/demo/README.md),
the [local Studio feature editor and results dashboard](apps/studio/README.md) and a searchable offline archive of
464 historical runs. A [private development stack](docs/STACK.md) runs one synthetic
preprocessing job at a time. Durable research jobs remain planned.

## Try an example without a camera

With Node.js 24.20.0 and npm 11.19.0, run `cd apps/demo`, `npm ci` and `npm run dev`. Open the printed URL. **Overview** introduces the platform. Open **Studio** for the proposed workflow, **Demo** to trace **Hello**, or **Engineering** for current capabilities and plans. **Research** covers evaluation methods and **About** explains the scope. The visitor site makes no predictions and never requests camera access. Run `npm run build` to prepare its checked static files in `apps/demo/dist/`.

## Try the camera demo

After installing the same dependencies, run `npm run demo` from `apps/demo` for the [local camera tools](https://github.com/peterbucci/signlab-platform/issues/12) adapted from the [original SignLab web app](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web). On a clean checkout, **Live Recognition** opens in **Preview only** mode so you can check your framing. **Record & Annotate** lets you record and review approved video. Recognition requires a verified original desktop export and the MediaPipe hand tracker. Trained weights and participant footage stay private.

The demo offers **Dense + Attention #459**, **TCN #439** and **LSTM #417**, in order of their [historical desktop results](docs/records/migration.md#what-is-available-immediately). It selects the first installed model. All three use the same single-hand detector and target 30 FPS. Open **Model settings** and enable **Compare on the same gesture** before starting the camera to compare their predictions on identical input.

Under **Evaluation**, choose [**Guided Recognition Test**](docs/how-to/test-recognition-accuracy.md) for 50 guided signs and ten no-sign checks. It compares all installed models on the same gestures. Uncheck **Advance automatically** at any time to pause after each prompt. Scores and optional hand coordinates stay in the tab unless you download them. Use [**Re-evaluate Saved Attempts**](docs/how-to/replay-saved-gestures.md#re-evaluate-a-saved-attempt) to open a private diagnostic download.

Follow the [setup and verification guide](apps/demo/README.md) to run either mode without a research API. See the [route and feature matrix](docs/reference/routes.md) for how the public and local builds differ.

## Compare classifiers and landmark inputs

From `apps/studio`, run `npm ci` and `npm run dev` with the Node and npm versions above.
Open [Results](http://127.0.0.1:5180/#results) to explore the 21 fresh runs in the
[single-hand study](docs/research/classifiers-results.md). Start with **Please** under **By sign**,
then open **Confusion** to see how often each model predicted **Thank you** instead.

Switch to [Landmark study](http://127.0.0.1:5180/#landmarks) to see what happened when
the same classifier could also track the wrist. The [landmark report](docs/research/landmarks-results.md)
explains which clips supported each of the ten input plans.

Open [Models × inputs](http://127.0.0.1:5180/#grid) to explore the [27-run comparison](docs/research/classifiers-by-inputs-results.md).
Choose a cell to compare models on the same inputs or wrist paths on the same model.
The [Studio guide](apps/studio/README.md#compare-model-results) explains the views and data.

## Open an old experiment

Download and extract the source or clone the repository. Open **[experiments.html](experiments.html)** from the local folder in a modern browser. Keep `legacy/runs.js` next to it in the `legacy` directory. GitHub displays the HTML source when browsing the repository online.

Choose **Compare all four** for the original desktop selections. Or filter by model and status, open a run ID to inspect its settings, and compare up to four records. All filtering stays on the device.

Python 3.10 or newer also works without third-party packages.

```shell
python tools/experiments.py
python tools/experiments.py list --model causal_tcn --status succeeded --search phase_c
python tools/experiments.py compare run-000354 run-000417 run-000439 run-000459
python tools/experiments.py list --csv > experiments.csv
python -B -m unittest discover -s tests
```

The archive preserves 457 completed runs, six failures and one entry still marked running at capture. Archived availability means a file was observed during the audit. It does not mean private files are bundled. Earlier experiments reused a clip-level split, so keep these scores separate from claims about new signers. See [evidence and source mapping](docs/records/migration.md).

## Choose the landmarks a model receives

From `apps/studio`, run `npm ci` and `npm run dev`. Open [Studio](http://127.0.0.1:5180) to
compare a wrist-centered hand with a version that also tracks wrist position relative to
the shoulders. The [feature plan guide](docs/reference/feature-plans.md) shows how to preview and
reuse a verified batch across classifiers.

## Train a desktop model locally

The [Python worker guide](services/worker/README.md) walks through a synthetic training run
for Dense + Attention #459, TCN #439 and LSTM #417. The worker supports both versioned
preprocessing plans. It trains fresh checkpoints outside the checkout and leaves the live
demo and original weights unchanged. No Studio, API or database is required.

## Research artifacts

The public repository contains the code, versioned settings, lockfiles, schemas, tests and small synthetic fixtures needed to reproduce experiments. Review model cards and aggregate reports for privacy, provenance and distribution rights before committing them. The [historical catalog](experiments.html) remains available offline for recovery.

The [private storage CLI](packages/storage/README.md) registers existing recordings and landmarks in place. It verifies files after a move and publishes immutable processed datasets tied to the inputs, feature plan, split, fitted statistics and code revision. The [PostgreSQL catalog](docs/reference/catalog.md) indexes verified manifest metadata and preserves the historical archive separately from execution.

## Development

Run `python tools/studio.py` at the repository root with Docker Compose v2 for
[private Studio and its synthetic worker](docs/STACK.md). Run the public website and
standalone camera tools independently with the commands above.

Start with the [verified development baseline](docs/how-to/set-up-development.md) for installation, all three current entry points and repeatable checks.

| Resource | What it answers |
| --- | --- |
| [GitHub Issues](https://github.com/peterbucci/signlab-platform/issues) | What work is planned and how will we verify it? |
| [Roadmap](docs/ROADMAP.md) | Which milestones depend on each other and what blocks release? |
| [Architecture](docs/explanation/architecture.md) | What runs in a browser worker, API process or training worker? |
| [Performance](docs/reference/performance.md) | How do we detect a fast-looking demo that loses gestures? |
| [Migration](docs/records/migration.md) | Which legacy features, experiments and private links survive? |

The study concerns isolated examples of five predefined gestures in continuous video. It does not establish general sign-language recognition or translation. See [provenance](NOTICE.md).
