"""Round-trip Studio's actual PostgreSQL documents inside the isolated intake worker."""
import json
import os
import sys
from pathlib import Path

from signlab_contracts.architectures import presets
from signlab_contracts.model_stage import Configuration
from signlab_storage import LocalStore
from signlab_storage.records import digest, encode
from signlab_worker.features.batch import _code_digest
from signlab_worker.prepare import adapter_digest
from signlab_worker.training.studio import validate_settings

store = LocalStore(Path(os.environ["SIGNLAB_RESULTS"]) / "managed")
settings = json.load(sys.stdin)
assert len(settings) == 9
verified = set()
for key, doc in settings.items():
    assert digest(doc) == key
    raw = encode(doc)
    config = Configuration.model_validate_json(raw)
    source = config.binding
    assert source.code == _code_digest(False) and source.adapter == adapter_digest()
    artifact = store.verify("processed-" + source.dataset_version)
    assert artifact.sha256 == source.output_sha256
    schedules = validate_settings(
        raw,
        order=encode(store.read_link(source.order)),
        receipt=encode(store.read_link(source.split)),
    )
    assert [item.seed for item in schedules] == config.training.seeds
    for item in schedules:
        assert item.architecture == config.architecture and item.epochs == config.training.epochs
        if item.architecture == presets()[item.architecture.id]:
            verified.add(item.architecture.id)
assert verified == set(presets())
assert "tensorflow" not in sys.modules and "keras" not in sys.modules
print("Verified all seven presets and nine persisted settings against worker contracts.")
