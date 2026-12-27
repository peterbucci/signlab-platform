import sys
from importlib.util import find_spec
from unittest.mock import MagicMock

import psycopg
import pytest
from fastapi.testclient import TestClient
from signlab_storage.catalog import MIGRATIONS

from signlab_api.app import create_app, probe_database

REQUEST = {
    "format": "signlab-job/1",
    "stage": "training",
    "handler": "synthetic",
    "manifest": {"format": "signlab-synthetic/1", "samples": [2, 1]},
    "threads": 1,
    "max_attempts": 2,
    "model": "fixture:model:1",
    "split_id": "fixture:split:1",
    "preprocessing_id": "fixture:processed:1",
    "seed": 7,
}


def test_openapi_contracts() -> None:
    schema = create_app().openapi()
    submit = schema["paths"]["/jobs"]["post"]
    assert submit["security"] == [{"HTTPBearer": []}]
    body = submit["requestBody"]["content"]["application/json"]["schema"]
    assert len(body["oneOf"]) == 5
    assert body["discriminator"]["propertyName"] == "stage"
    models = schema["components"]["schemas"]
    assert models["SyntheticInput"]["properties"]["samples"]["maxItems"] == 64
    assert models["Training"]["properties"]["max_attempts"]["maximum"] == 3
    assert "token" not in models["Status"]["properties"]


def test_boundaries_and_queue(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_TOKEN", "worker")
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "operator")
    with TestClient(create_app(lambda: True), base_url="http://localhost") as client:
        assert client.get("/health").json() == {"api": "ok", "postgres": "ok"}
        assert client.post("/jobs", json=REQUEST).status_code == 401
        assert client.post("/queue/claim").status_code == 401
        client.headers.update({"Authorization": "Bearer worker"})
        assert client.post("/jobs", json=REQUEST).status_code == 401
        client.headers.update({"Authorization": "Bearer operator"})
        assert client.post("/queue/claim").status_code == 401
        assert client.post("/jobs", json=REQUEST).status_code == 422
        client.headers.update({"Idempotency-Key": "train-7"})
        assert client.post("/jobs", content=b" " * 4097).status_code == 413
        assert client.post("/jobs", content=iter([b"{}"])).status_code == 411
        assert client.post("/jobs", json=REQUEST, headers={"Origin": "null"}).status_code == 403
        for change in (
            {"format": "signlab-job/2"},
            {"handler": "real"},
            {"stage": "unknown"},
            {"seed": True},
            {"seed": -1},
            {"max_attempts": 4},
            {"threads": 2},
            {"model": "private"},
            {"path": "do-not-echo"},
            {"split_id": "bad"},
        ):
            reply = client.post("/jobs", json={**REQUEST, **change})
            assert reply.status_code == 422
            assert reply.json() == {"detail": "invalid_contract"}
        for field in REQUEST:
            assert (
                client.post(
                    "/jobs", json={k: v for k, v in REQUEST.items() if k != field}
                ).status_code
                == 422
            )
        monkeypatch.delenv("SIGNLAB_DISPATCH_PASSWORD", raising=False)
        assert client.post("/jobs", json=REQUEST).json() == {"detail": "queue_unavailable"}
        for name in ("tensorflow", "keras", "mediapipe", "signlab_worker"):
            assert name not in sys.modules
            assert find_spec(name) is None


def test_health_matches_migration_history(monkeypatch: pytest.MonkeyPatch) -> None:
    versions = sorted(int(path.name.split("_")[0]) for path in MIGRATIONS.glob("*.sql"))
    latest = len(versions)
    assert versions and versions == list(range(1, latest + 1))
    connect = MagicMock()
    monkeypatch.setattr(psycopg, "connect", connect)
    result = connect.return_value.__enter__.return_value.execute.return_value
    result.fetchone.return_value = (latest, latest)
    assert probe_database()
    for version in (latest - 1, latest + 1):
        result.fetchone.return_value = (version, version)
        assert not probe_database()
    result.fetchone.return_value = (latest - 1, latest)
    assert not probe_database()


def test_database_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    def unavailable(**kwargs: object) -> None:
        raise psycopg.OperationalError("private connection details")

    monkeypatch.setattr(psycopg, "connect", unavailable)
    assert not probe_database()
    with TestClient(create_app(), base_url="http://localhost") as client:
        reply = client.get("/health")
        assert reply.status_code == 503
        assert reply.json() == {"detail": "database_unavailable"}
