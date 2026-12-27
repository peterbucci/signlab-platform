# Training inputs

The files the desktop training worker accepts. To review a split and start a fit, see
[Train with the worker](../how-to/train-with-the-worker.md).

Create a private [reviewed source manifest](../research/centering-protocol.md#prepare-a-development-run-with-explicit-session-ids)
from an approved dataset. The audit produces one [input manifest](../../services/worker/src/signlab_worker/training/inputs.py)
per feature plan in the format below. Only the exact generated fixture can train without a receipt.
Only use observations cleared for training. Exclude sealed labels and records **before**
producing the projection. The worker checks the supplied metadata. Permission and signer
identity must be verified upstream.

| Field | Required value |
| --- | --- |
| `format`, `purpose` | `signlab-desktop-training/1`, `development` |
| `dataset_id`, `split_id` | Immutable dataset and split identifiers. Pass the same split ID to `--split` |
| `plan` | `signlab-desktop-preprocessing/1` for v1 or `signlab-desktop-preprocessing/2` for v2 |
| `label_order` | `["hello", "no", "please", "thank you", "yes"]` in that order. Map a verified `thank_you` alias before building this projection |
| `samples` | Ordered array with `artifact_id`, lowercase file `sha256`, `label`, `partition` (`train` or `validation`), `signer_id`, `session_id`, `recording_id` per clip |

Use pseudonymous, globally scoped group IDs, including the parent recording ID. IDs are
1–128 ASCII letters, numbers, underscores or hyphens, beginning with a letter or number.
Each partition needs all five signs. Signers, sessions and parent recordings cannot overlap.
The worker rejects unknown fields, test partitions, duplicate IDs, duplicate file hashes and
byte-identical observations with different NPY encodings. Limits are 8 MB per manifest,
10,000 samples and 2 MiB per artifact.

The [PopSign development projection](../research/centering-protocol.md#reproduce-the-popsign-development-comparison)
has a distinct review format (`signlab-centering-popsign/1`) and training format
(`signlab-desktop-popsign/1`). Its `popsign-signer-v1` split groups every clip from a
verified provider signer together. Session IDs must remain null. Original source clips
keep their recording IDs. Other imports and independent replay require explicit sessions.

The audit reads one `<artifact_id>.npy` next to the source manifest, with no
links. Supply NPY v1/v2, float32, (N, 21, 3), unmirrored image XYZ, at least ten observations
in capture order. Input hashes are checked before preprocessing. Cached features, object arrays,
padding and implicit splits are unsupported. Keep the input manifest, raw sources and split
version immutable. A new plan needs its own projection, even when raw clips stay the same.
