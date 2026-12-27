"""Source launcher safety checks. No access to a developer's containers or files."""
import json
import socket
import subprocess
import unittest
from unittest.mock import patch

from tools import desktop as app


class DesktopChecks(unittest.TestCase):
    def test_occupied_port(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            sock.listen()
            with self.assertRaisesRegex(app.Problem, "occupied"):
                app.check_port(sock.getsockname()[1])

    @patch.object(app.shutil, "which", return_value=None)
    def test_engine_missing(self, _):
        with self.assertRaisesRegex(app.Problem, "Install Docker"):
            app.engine()

    @patch.object(app.subprocess, "run")
    def test_permission_failure_redacts_output(self, run):
        run.return_value = subprocess.CompletedProcess([], 1, b"", b"access is denied PRIVATE")
        with self.assertRaisesRegex(app.Problem, "Access denied") as failure:
            app.run("docker")
        self.assertNotIn("PRIVATE", str(failure.exception))

    @patch.dict(app.os.environ, {"DOCKER_HOST": "", "SIGNLAB_INBOX": ""})
    @patch.object(app.shutil, "which", return_value="docker")
    def test_remote_engine_stopped_engine_and_old_compose(self, _):
        local = "npipe:////./pipe/dockerDesktopLinuxEngine"
        for outputs in (["tcp://remote"], [local, "windows"], [local, "linux", "2.1.0"],
                        [local, app.Problem("stopped")]):
            with patch.object(app, "run", side_effect=outputs), self.assertRaises(app.Problem):
                app.engine()

    def test_refuse_foreign_ports_private_mounts_and_writable_api(self):
        cid = "a" * 64
        labels = json.dumps({"com.docker.compose.service": "api"})
        volume = {"Type": "volume", "Name": app.PROJECT+"_job-results", "Destination": "/results", "RW": False}

        def inspect(host, mounts):
            ports = {"8000/tcp": [{"HostIp": host, "HostPort": "8000"}]}
            line = "|".join([labels, cid, "running", json.dumps(ports), json.dumps(mounts)])
            with patch.object(app, "run", side_effect=[cid, line]):
                return app.inspect_services("docker")

        self.assertIn("api", inspect("127.0.0.1", [volume]))
        with self.assertRaises(app.Problem):
            inspect("0.0.0.0", [volume])
        with self.assertRaises(app.Problem):
            inspect("127.0.0.1", [volume, {"Type": "bind", "Destination": "/inbox"}])
        with self.assertRaises(app.Problem):
            inspect("127.0.0.1", [dict(volume, RW=True)])

    @patch.object(app, "engine", return_value="docker")
    @patch.object(app.studio, "credentials", return_value={"SIGNLAB_DB_PASSWORD": "test"*10})
    def test_stopped_service_no_recreate_and_busy_stop_refused(self, *_):
        stack = {s: (s, "running") for s in app.SERVICES}
        stopped = dict(stack, worker=("worker", "exited"))
        volumes = "\n".join(app.PROJECT+"_"+v for v in ["catalog-data", "job-results"])
        with patch.object(app, "inspect_services", side_effect=[stopped, stack]), patch.object(
            app, "run", side_effect=[volumes, "", "healthy\n"*5, "missing", ""]
        ) as calls:
            result = app.control("start")
            self.assertFalse(result["assets"])
            up = calls.call_args_list[1].args
            self.assertTrue({"up", "--no-recreate", "--no-build", "--wait", "never"} <= set(up))
        with patch.object(app, "inspect_services", return_value=stack), patch.object(
            app, "run", side_effect=[volumes, "1"]
        ) as calls, self.assertRaisesRegex(app.Problem, "Jobs are active"):
            app.control("stop")
        self.assertFalse(any("stop" in call.args for call in calls.call_args_list))

    @patch.object(app, "engine", return_value="docker")
    @patch.object(app, "inspect_services", return_value={})
    @patch.object(app, "run", return_value=app.PROJECT + "_job-results")
    def test_partial_storage_requires_recovery(self, *_):
        with self.assertRaisesRegex(app.Problem, "volume is missing"):
            app.control("start")
