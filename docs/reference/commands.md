# Local commands

Commands that start each application, and the settings they read. For the full private stack, see
the [stack guide](../STACK.md).

## Entry points

After [setting up a checkout](../how-to/set-up-development.md), start each from the repository root in its own shell. Use the printed loopback URL and stop
each foreground command with Ctrl+C. Only the visitor build belongs on a public static host.

| Command | Default URL | Smoke check |
| --- | --- | --- |
| `npm --prefix apps/demo run dev` | http://127.0.0.1:5173/ | Explore the illustrated Hello sequence, Research and About without a camera prompt. Vite can choose another free port. |
| `npm --prefix apps/demo run demo` | http://127.0.0.1:4176/ | Open Live Recognition, Evaluation and Record & Annotate. Expect Preview only with no verified classifier. Start capture only with consent. |
| `npm --prefix apps/studio run dev` | http://127.0.0.1:5180/ | Open Feature plans, Results and Landmark study. The port is strict. Unsaved edits live in the tab. |

## Local assets and settings

No credentials, environment file or database are needed. Leave `VITE_SIGNLAB_*` unset.
The [camera launcher](../how-to/enable-local-recognition.md) uses ignored `artifacts/comparison` and
`artifacts/mediapipe` by default. Optional `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT`
select approved directories. A missing hand task may trigger a pinned public download.
Use an explicit local task root for offline testing. The [catalog](../../apps/demo/resources/comparison-models-v1.json)
pins three original ONNX exports. A missing optional export and a failed integrity check are
different conditions. Never bypass the integrity check. Keep the [candidate](../research/centering-protocol.md)
and research checkpoints separate. The offline catalog opens from [experiments.html](../../experiments.html).

## Command-line tools

The [storage CLI](../../packages/storage/README.md) indexes private files and verifies immutable
outputs. The [worker CLI](../../services/worker/README.md) runs extraction and offline experiments on
demand. Neither needs a daemon, the API or PostgreSQL. The private stack applies its own versioned
migrations. Do not start the historical prototype or apply its migrations to SignLab Platform.

The standalone launcher remains available through the acceptance and rollback gates in
[#87](https://github.com/peterbucci/signlab-platform/issues/87) and
[#114](https://github.com/peterbucci/signlab-platform/issues/114).
