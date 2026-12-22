import sys
from importlib.util import find_spec

import psycopg
import pytest
from fastapi.testclient import TestClient

from signlab_api.app import create_app, probe_database

MANIFEST = {"format": "signlab-synthetic/1", "samples": [2, 1]}
AUTH = {"Authorization": "Bearer test-only"}


def test_openapi_contracts() -> None:
    schema = create_app().openapi()
    submit = schema["paths"]["/runs"]["post"]
    assert submit["security"] == [{"HTTPBearer": []}]
    body = submit["requestBody"]["content"]["application/json"]["schema"]
    assert body["$ref"] == "#/components/schemas/SyntheticInput"
    models = schema["components"]["schemas"]
    assert models["SyntheticInput"]["properties"]["samples"]["maxItems"] == 64
    assert models["SyntheticOutput"]["properties"]["format"]["const"] == "signlab-deltas/1"


def test_boundaries_and_queue(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_TOKEN", "test-only")
    with TestClient(create_app(lambda: True), base_url="http://localhost") as client:
        assert client.get("/health").json() == {"api": "ok", "postgres": "ok"}
        assert client.get("/runs").status_code == 401
        assert client.post("/runs", json=MANIFEST).status_code == 401
        client.headers.update(AUTH)
        assert client.get("/runs").json() == []
        assert client.post("/runs", content=b" " * 4097).status_code == 413
        assert client.post("/runs", content=iter([b"{}"])).status_code == 411
        assert client.post("/runs", json=MANIFEST, headers={"Origin": "null"}).status_code == 403
        invalid = client.post("/runs", json={**MANIFEST, "path": "do-not-echo"})
        assert invalid.status_code == 422
        assert invalid.json() == {"detail": "invalid_contract"}
        assert client.post("/runs", json=MANIFEST).status_code == 202
        assert client.post("/runs", json=MANIFEST).status_code == 429
        job = client.post("/queue/claim").json()
        assert job["manifest"] == MANIFEST
        assert client.post("/queue/claim").status_code == 204
        assert client.get("/runs").json()[0]["status"] == "running"
        assert client.post("/runs", json=MANIFEST).status_code == 429
        result = {"format": "signlab-deltas/1", "deltas": [-1]}
        assert client.post("/queue/stale/complete", json=result).status_code == 409
        url = f"/queue/{job['run_id']}/complete"
        assert client.post(url, json=MANIFEST).status_code == 422
        wrong_shape = {**result, "deltas": [1, 2]}
        assert client.post(url, json=wrong_shape).status_code == 422
        assert client.post(url, json=result).status_code == 200
        assert client.post(url, json=result).status_code == 409
        assert client.get("/runs").json()[0]["result"] == result
        assert client.post("/runs", json=MANIFEST).status_code == 202
        assert len(client.get("/runs").json()) == 1
        for name in ("tensorflow", "keras", "mediapipe", "signlab_worker"):
            assert name not in sys.modules
            assert find_spec(name) is None


def test_database_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    def unavailable(**kwargs: object) -> None:
        raise psycopg.OperationalError("private connection details")

    monkeypatch.setattr(psycopg, "connect", unavailable)
    assert not probe_database()
    with TestClient(create_app(), base_url="http://localhost") as client:
        reply = client.get("/health")
        assert reply.status_code == 503
        assert reply.json() == {"detail": "database_unavailable"}
