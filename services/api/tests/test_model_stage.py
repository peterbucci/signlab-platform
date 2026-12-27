from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from signlab_contracts.architectures import presets
from signlab_contracts.model_stage import Options

from signlab_api.app import create_app


def test_authorized_workspace(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    with TestClient(create_app(), base_url="http://localhost") as client:
        route = f"/monitor/experiments/{uuid4()}/model"
        assert client.get(route).status_code == 403
        client.headers.update(
            {
                "Sec-Fetch-Site": "same-origin",
                "X-Studio-Origin": "http://localhost",
                "Origin": "http://localhost",
            }
        )
        assert client.get(route).status_code == 401
        assert client.post(route, json={}).status_code == 401


def test_configuration_contract() -> None:
    policy = {
        "optimizer": "adam",
        "learning_rate": 0.0003,
        "batch_size": 32,
        "patience": 8,
        "monitor": "val_accuracy",
        "threads": 1,
        "epochs": 30,
        "seeds": [42, 43],
    }
    for architecture in presets().values():
        doc = Options.model_validate(
            {"architecture": architecture.model_dump(), "training": policy}
        )
        assert Options.model_validate_json(doc.model_dump_json()) == doc
    for bad in [
        {"id": "mamba"},
        {"id": "dense-459-v1", "width": 128},
        {"id": "transformer-v1", "width": 65, "heads": 4},
        {"id": "mamba-v1", "dropout": 0.1},
    ]:
        with pytest.raises(ValidationError):
            Options.model_validate({"architecture": bad, "training": policy})
    edits: list[dict[str, object]] = [
        {"optimizer": "sgd"},
        {"seeds": [42, 42]},
        {"seeds": [False]},
        {"seeds": []},
        {"epochs": 31},
        {"learning_rate": 0.1},
        {"batch_size": 16},
        {"patience": 2},
        {"threads": 2},
    ]
    for edit in edits:
        with pytest.raises(ValidationError):
            Options.model_validate(
                {"architecture": {"id": "dense-459-v1"}, "training": policy | edit}
            )
