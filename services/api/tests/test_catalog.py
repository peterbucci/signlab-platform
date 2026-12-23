from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from signlab_storage import queries

from signlab_api.app import create_app


def test_operator_only_and_bounded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_TOKEN", "synthetic")
    monkeypatch.setenv("SIGNLAB_CATALOG_TOKEN", "operator")
    with TestClient(create_app(), base_url="http://localhost") as client:
        assert client.get("/catalog/runs").status_code == 401
        client.headers.update({"Authorization": "Bearer synthetic"})
        assert client.get("/catalog/runs").status_code == 401
        client.headers.update({"Authorization": "Bearer operator"})
        assert client.post("/queue/claim").status_code == 401
        assert client.post("/jobs", json={}).status_code == 401
        assert client.get("/catalog/runs", headers={"Origin": "null"}).status_code == 403
        for route in [
            "runs?limit=101",
            "runs?limit=0",
            "runs?status=bad",
            "runs?after=1",
            "artifacts?after=bad",
            "artifacts/invalid",
            "datasets/wrong",
            "runs/wrong",
        ]:
            assert client.get("/catalog/" + route).status_code == 422

        def read(*args: Any, **kwargs: Any) -> list[dict[str, Any]]:
            return []

        monkeypatch.setattr(queries, "read", read)
        assert client.get("/catalog/artifacts/" + "a" * 64).status_code == 404
        for path in ("artifacts", "datasets", "runs", "reports"):
            reply = client.get("/catalog/" + path)
            assert reply.headers["cache-control"] == "no-store"
            assert reply.json() == {"items": [], "next_cursor": None}

        def offline(*args: Any, **kwargs: Any) -> None:
            raise psycopg.OperationalError("sensitive details")

        monkeypatch.setattr(queries, "read", offline)
        assert client.get("/catalog/runs").json() == {"detail": "catalog_unavailable"}
