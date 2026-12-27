# Application routes

Hash routes and local addresses for the public site, the local camera tools and Studio. For
the reasons behind the split, see the [architecture](../explanation/architecture.md).

## Public site and local tools

Run these commands from `apps/demo` after [installing the dependencies](../../apps/demo/README.md). The study covers five isolated gestures, **Hello**, **No**, **Please**, **Thank you** and **Yes**. The public example illustrates Hello. It provides no live accuracy evidence.

| Mode | Routes and actions | Inputs and outputs |
| --- | --- | --- |
| Public site · `npm run dev` or `npm run build` | **Overview** at `/`, **Studio** storyboard at `/#/studio`, **Demo** at `/#/demo` (also `/#/example`), **Engineering** at `/#/engineering`, **Research** at `/#/research` and **About** at `/#/about`. | Static assets supply the illustration. No camera permission, model, file picker, uploads or research requests. |
| Local tools · `npm run demo` without models | **Live Recognition** opens in preview mode. **Camera Help** and **Record & Annotate** remain available. | Preview stays in the tab. Recording and annotation can read selected video and review files and write private video, timing, labels and manifests to local storage. |
| Local tools · `npm run demo` with verified models and hand tracker | The same local tools with recognition enabled, plus **Evaluation** for guided tests and saved attempts. | On-device workers turn frames into hand coordinates and predictions. Guided tests can export scores and optional diagnostics. Saved-attempt comparison reads diagnostic JSON locally with the camera off. |
| Future approved public live release | Keep the example available. Offer an explicit camera start on the visitor page only after release approval. Keep local research routes excluded. | Distribute only reviewed models and matching tracker assets. Process frames on device. Fall back to the example when recognition is unavailable. |

The local launcher serves a temporary build on loopback. Adding desktop exports there cannot enable recognition in the public `dist/` output. Public release checks cover direct links, deferred code and static assets. Keep recordings, annotation files and landmark diagnostics outside the repository and deployment tree.

The public site and model distribution have separate release decisions. An approved live build requires [device qualification](https://github.com/peterbucci/signlab-platform/issues/17) and [review of the exact bundle and its distribution rights](https://github.com/peterbucci/signlab-platform/issues/33). See the [verification commands](../../apps/demo/README.md#verify-from-appsdemo) and [release rehearsal](https://github.com/peterbucci/signlab-platform/issues/90).

## Studio

Studio opens at http://127.0.0.1:5180/. An empty hash opens **Experiments**.

| Route | Page |
| --- | --- |
| `#experiments` | Saved experiments. `#experiments/<id>/<stage>` opens one stage, such as `extract`, `evaluate`, `register` or `history`. |
| `#datasets` | Dataset versions and generated samples. |
| `#library` | Model registry. |
| `#compare` | Stored reports from the current workspace. |
| `#jobs` | Jobs & lineage. `#jobs/<job-id>` selects one job. |
| `#plans` | Standalone feature plan editor. |
| `#camera` | Camera lab, including links to the local tools. |
| `#results`, `#landmarks`, `#grid` | The classifier, landmark and model-by-input studies. |

## Old local bookmarks

Open existing local bookmarks at the local launcher's address. The public site sends unknown hash routes back to **Overview**. It never forwards visitors to a private workspace.

| Previous name | Current destination | Local route or location |
| --- | --- | --- |
| Demo | Live Recognition | `/` |
| Guide | Camera Help | `/#/guide` beside the camera |
| Accuracy | Evaluation → Guided Recognition Test | `/#/accuracy` with verified assets |
| Replay | Evaluation → Re-evaluate Saved Attempts | `/#/replay` with verified assets |
| Sessions | Record & Annotate | `/#/sessions` |
| Recognition Analysis | Error Analysis | Within guided test results when gesture review is enabled and scores are visible |
| Experiments | Experiment Explorer (planned in Studio) | Open the [offline archive](../../README.md#open-an-old-experiment) today |

See the [visitor walkthrough](../../apps/demo/README.md#visitor-site) and [file guide](../../apps/demo/README.md#open-saved-work) for the steps to inspect a saved attempt or resume video annotation.
