import json
import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from signlab_storage import jobs

from signlab_api.app import create_app
from signlab_api.monitor import signed


def test_monitor_authorization_and_expiry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    with TestClient(create_app(), base_url="http://localhost") as client:
        assert client.get("/monitor/jobs").status_code == 403
        client.headers.update(
            {"Sec-Fetch-Site": "same-origin", "X-Studio-Origin": "http://localhost"}
        )
        assert client.get("/monitor/jobs").status_code == 401
        assert client.post("/monitor/session", json={"code": "private"}).status_code == 403
        client.headers.update({"Origin": "http://localhost"})
        route = f"/monitor/experiments/{uuid4()}/prepare"
        assert client.get(route).status_code == 401
        assert client.post(route, json={}).status_code == 401
        for offset in [-1, 30]:
            end = str(int(time.time()) + offset)
            code = end + "." + signed("pair", end)
            response = client.post("/monitor/session", json={"code": code})
            assert code not in response.text
            if offset < 0:
                assert response.status_code == 401
            else:
                assert response.status_code == 200
                assert "HttpOnly" in response.headers["set-cookie"]
        monkeypatch.setattr(jobs, "call", lambda *args: {"items": []})
        assert client.get("/monitor/jobs").json() == {"items": []}
        assert client.get(route).json() == []
        assert client.post(route, content=b" " * 65537).status_code == 413
        assert client.post("/monitor/check", content=b" " * 4097).status_code == 413
        assert client.post(route, headers={"Origin": "http://other"}, json={}).status_code == 403
        # The paired cookie never authorizes obtaining a worker recipe or publishing features.
        for operation in ["recipe", "features"]:
            assert client.post(f"/queue/{uuid4()}/{operation}", json={}).status_code == 401
        assert client.post("/jobs", json={}).status_code == 401
        assert client.post("/monitor/check", headers={"Origin": "http://other"}).status_code == 403
        assert (
            client.get("/monitor/jobs", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
        )
        monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "changed")
        assert client.get("/monitor/jobs").status_code == 401


def test_bounded_replay(monkeypatch: pytest.MonkeyPatch) -> None:
    job = str(uuid4())
    path = f"/jobs/{job}/events"
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    with TestClient(create_app(), base_url="http://localhost") as client:
        assert client.get(path).status_code == 401
        client.headers.update({"Authorization": "Bearer test"})
        for bad in ["-1", "9007199254740992", "bad"]:
            assert client.get(path + "?after=" + bad).status_code == 422
            assert client.get(path, headers={"Last-Event-ID": bad}).status_code == 422

        def read(name: str, target: object, cursor: int) -> dict[str, object]:
            assert name == "job_feed" and cursor == 5
            return {
                "format": "signlab-events/1",
                "events": [],
                "trimmed_through": 0,
                "reset": False,
                "job": {
                    "job_id": job,
                    "run_id": None,
                    "stage": "training",
                    "status": "failed",
                    "attempts": 2,
                    "max_attempts": 2,
                    "event_seq": 5,
                    "lease_until": None,
                    "seed": 7,
                    "created_at": "2026-01-01T00:00:00Z",
                    "revision_id": job,
                    "experiment_id": job,
                    "output_id": None,
                    "lease_expired": False,
                    "private": "never-echo",
                },
            }

        monkeypatch.setattr(jobs, "call", read)
        reply = client.get(path + "?after=1&stream=true", headers={"Last-Event-ID": "5"})
        assert reply.headers["content-type"].startswith("text/event-stream")
        assert reply.text.startswith("id: 5\ndata: ") and "never-echo" not in reply.text
        assert json.loads(reply.text.split("data: ")[1]) == client.get(path + "?after=5").json()
