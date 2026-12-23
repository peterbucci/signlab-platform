from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from signlab_contracts.training import Epoch

from signlab_api.app import create_app
from signlab_api.training import verified_bytes


def test_authorized_workspace(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    with TestClient(create_app(), base_url="http://localhost") as client:
        route = f"/monitor/experiments/{uuid4()}/train"
        assert client.get(route).status_code == 403
        assert client.post("/queue/claim-fit").status_code == 401
        for operation in ("epoch", "trained", "fit-input"):
            assert client.post(f"/queue/{uuid4()}/{operation}", json={}).status_code == 401
        client.headers.update(
            {
                "Sec-Fetch-Site": "same-origin",
                "X-Studio-Origin": "http://localhost",
                "Origin": "http://localhost",
            }
        )
        assert client.get(route).status_code == 401
        assert client.post(route, json={}).status_code == 401


@pytest.mark.parametrize("value", [-1.0, float("nan"), float("inf"), 1.01])
def test_reject_invalid_metrics(value: float) -> None:
    with pytest.raises(ValidationError):
        Epoch(epoch=1, best=1, accuracy=value, val_accuracy=0.2, loss=1.0, val_loss=0.8)


def test_verified_bytes_fail_closed(tmp_path: Path) -> None:
    data = b"generated test material"
    key = sha256(data).hexdigest()
    file = tmp_path / key
    with pytest.raises(OSError):
        verified_bytes(tmp_path, key, len(data))
    file.write_bytes(data)
    assert verified_bytes(tmp_path, key, len(data)) == data
    with pytest.raises(ValueError):
        verified_bytes(tmp_path, key, len(data) - 1)
    file.write_bytes(data[::-1])
    with pytest.raises(ValueError):
        verified_bytes(tmp_path, key, len(data))
