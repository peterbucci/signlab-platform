# SignLab Platform

A research workspace for five-gesture recognition, with a browser demo that processes video on the user's device. The conversion separates research jobs from the live camera loop so a slow training run cannot queue webcam requests.

**Available now** · A [standalone browser demo](apps/demo/README.md) and a searchable offline archive of 464 historical runs. React Studio, FastAPI and background training jobs are planned.

## Try the camera demo

The [issue #12 implementation](https://github.com/peterbucci/signlab-platform/issues/12) adapts the [original SignLab web app](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web). A clean checkout opens in **Preview only** mode. Recognition requires the verified local development model and MediaPipe tasks. No trained candidate or participant footage ships with the demo.

Follow the [setup and verification guide](apps/demo/README.md) to run either mode without a research API.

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

The archive preserves 457 completed runs, six failures and one entry still marked running at capture. Archived availability means a file was observed during the audit. It does not mean private files are bundled. Earlier experiments reused a clip-level split, so keep these scores separate from claims about new signers. See [evidence and source mapping](docs/MIGRATION.md).

## Conversion priorities

1. **S05** · Verify on-device recognition with the research API stopped and keep the development model out of public builds.
2. **S06–S10** · Time the complete path through the visible result. Inject stalls and check for missed, merged and repeated gestures.
3. **S01–S04** · In parallel, verify the historical index, resolve relocated private artifacts and rehearse recovery.
4. **S11–S29** · Build the workspace, migrate workflows, rerun the detection checks while training and rehearse cutover.

| Resource | What it answers |
| --- | --- |
| [Roadmap](docs/ROADMAP.md) | Which stories are ready, and what must happen first? |
| [Architecture](docs/ARCHITECTURE.md) | What runs in a browser worker, API process or training worker? |
| [Performance](docs/PERFORMANCE.md) | How do we detect a fast-looking demo that loses gestures? |
| [Migration](docs/MIGRATION.md) | Which legacy features, experiments and private links survive? |
| [Issue definitions](planning/backlog.json) | What are the acceptance criteria for each of the 36 issues? |
| [Maintainer setup](docs/PUBLISH.md) | How is the initial GitHub backlog populated and verified? |

The study concerns isolated examples of five predefined gestures in continuous video. It does not establish general sign-language recognition or translation. See [provenance](NOTICE.md).
