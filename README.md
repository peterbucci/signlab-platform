# SignLab Platform

SignLab recognizes five signs, **Hello**, **No**, **Please**, **Thank you** and **Yes**, from hand
movement in video. The browser demo processes video on your device. Studio is a private workspace
for preparing data and training models. Research jobs run apart from the live camera, so a slow
training run cannot hold up recognition.

## Try it

You need Node.js 24.20.0 and npm 11.19.0. This opens the visitor site. It makes no predictions and never
requests camera access.

```sh
cd apps/demo
npm ci
npm run dev
```

| Next | Start here |
| --- | --- |
| Tour the site | [Take a first look](docs/tutorials/first-look.md) |
| Use your camera | [Turn on local recognition](docs/how-to/enable-local-recognition.md) |
| Run Studio with Docker | [Run the private stack](docs/how-to/run-the-private-stack.md), then [run your first experiment](docs/tutorials/first-studio-experiment.md) |
| Train a model without Studio | [Train on synthetic data](docs/tutorials/train-a-synthetic-model.md) |
| See what the studies found | [Explore the study results](docs/how-to/explore-study-results.md) |
| Open an old experiment | [Use the experiment archive](docs/how-to/use-the-experiment-archive.md) |

On a clean checkout the camera tools open in **Preview only**. Predictions need private model files.

## What works today

- **Visitor site and camera tools** in [`apps/demo`](apps/demo/README.md), adapted from the
  [original SignLab web app](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web).
- **Studio** in [`apps/studio`](apps/studio/README.md). It takes an experiment from dataset to registered report
  using generated single-hand data. A [run on real clips](docs/research/popsign-pilot.md) still needs approval.
- **Command-line tools** for [extraction and training](services/worker/README.md) and
  [private storage](packages/storage/README.md).
- **An offline archive** of 464 historical runs.

## Documentation

The [documentation index](docs/README.md) lists every tutorial, guide and reference page.

| Resource | What it answers |
| --- | --- |
| [Development setup](docs/how-to/set-up-development.md) | How do I install everything and run the checks? |
| [Architecture](docs/explanation/architecture.md) | What runs in the browser, the API and the workers? |
| [Performance](docs/reference/performance.md) | How do we detect a fast-looking demo that loses gestures? |
| [Roadmap](docs/ROADMAP.md) | Which milestones depend on each other and what blocks release? |
| [GitHub Issues](https://github.com/peterbucci/signlab-platform/issues) | What work is planned and how will we verify it? |

## Scope and private files

The study concerns isolated examples of five predefined gestures in continuous video. It does not
establish general sign-language recognition or translation. See [provenance](NOTICE.md).

This public repository holds the code, versioned settings, lockfiles, schemas, tests and small
synthetic fixtures needed to reproduce experiments. Trained weights and participant footage stay
private. Review model cards and aggregate reports for privacy, provenance and distribution rights
before committing them.
