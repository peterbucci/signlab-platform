import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from signlab_storage import jobs

from signlab_api.app import create_app
from signlab_api.monitor import signed


def test_draft_metadata_and_frozen_history(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    experiment, draft, frozen = uuid4(), uuid4(), uuid4()
    row = {
        "experiment_id": experiment,
        "id": draft,
        "revision": 1,
        "draft": True,
        "name": "Current name",
        "version_id": None,
        "copied_from": None,
        "streams": [],
        "reuse_job": None,
        "job": None,
    }
    calls: list[tuple[object, ...]] = []

    def call(*args: object) -> dict[str, object]:
        calls.append(args)
        if args[0] == "studio_experiments":
            return {"items": [row]}
        if args[0] == "studio_revisions":
            return {"items": [{**row, "id": frozen, "draft": False, "name": "Old name"}]}
        assert args == ("studio_rename", experiment, "New name", "Current name")
        return {"id": experiment}

    monkeypatch.setattr(jobs, "call", call)
    with TestClient(create_app(), base_url="http://localhost") as client:
        client.headers.update(
            {
                "Sec-Fetch-Site": "same-origin",
                "X-Studio-Origin": "http://localhost",
                "Origin": "http://localhost",
            }
        )
        path = f"/monitor/experiments/{experiment}/rename"
        body = {"name": "New name", "previous_name": "Current name"}
        assert client.get("/monitor/experiment-revisions").status_code == 401
        assert client.post(path, json=body).status_code == 401
        assert calls == []
        end = str(int(time.time()) + 30)
        assert (
            client.post(
                "/monitor/session", json={"code": end + "." + signed("pair", end)}
            ).status_code
            == 200
        )
        current = client.get("/monitor/experiments").json()[0]
        assert current["draft"] is True and current["id"] == str(draft)
        history = client.get("/monitor/experiment-revisions").json()[0]
        assert history["draft"] is False and history["id"] == str(frozen)
        assert client.post(path, json={**body, "name": ""}).status_code == 422
        assert client.post(path, json=body).json() == {"id": str(experiment)}
        assert [args[0] for args in calls] == [
            "studio_experiments",
            "studio_revisions",
            "studio_rename",
        ]
