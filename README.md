# SignLab

SignLab is a workspace for building sign recognition models. Prepare video, train and compare
models, and follow every result back to the data behind it. Then try a model live in your browser,
where video stays on your device.

## What you can do

- **Prepare and train in Studio.** Take an experiment from a dataset to a trained, evaluated and
  registered model. Every version, setting and result is saved.
- **Try models on your camera.** Compare models on the same gesture, record sessions and replay
  them to see what was missed.
- **Tour the public site.** It explains how recognition works, with no camera or model needed.

## Try it

You need Node.js 24.20.0 and npm 11.19.0. This opens the public site.

```sh
cd apps/demo
npm ci
npm run dev
```

| Next | Start here |
| --- | --- |
| Tour the site | [Take a first look](docs/tutorials/first-look.md) |
| Run Studio with Docker | [Run the private stack](docs/how-to/run-the-private-stack.md), then [run your first experiment](docs/tutorials/first-studio-experiment.md) |
| Use your camera | [Turn on local recognition](docs/how-to/enable-local-recognition.md) |
| Train a model without Studio | [Train on synthetic data](docs/tutorials/train-a-synthetic-model.md) |

## How it fits together

The [public site and camera tools](apps/demo/README.md) run in the browser.
[Studio](apps/studio/README.md) sends work to an API, and separate
[workers](services/worker/README.md) extract landmarks and train models. PostgreSQL records what
ran, and large files stay in [private storage](packages/storage/README.md). A slow training run
cannot hold up live recognition. Read more in [Architecture](docs/explanation/architecture.md).

## Current limits

- Models recognize five signs: Hello, No, Please, Thank you and Yes. This is not general sign
  language recognition or translation.
- Studio's full workflow runs on generated data. A [run on real clips](docs/research/popsign-pilot.md)
  needs approval first.
- No trained model is included. Without private model files, the camera tools open in
  **Preview only**.

## Learn more

- [All documentation](docs/README.md) and the [roadmap](docs/ROADMAP.md)
- [Set up a development checkout](docs/how-to/set-up-development.md)
- [Studies behind the models](https://github.com/peterbucci/signlab-research)
- [Provenance and credits](NOTICE.md)

Trained weights and recordings of people stay private and out of this repository.
