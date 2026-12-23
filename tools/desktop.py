"""Windows source launcher and private service control for Electron. No shell eval."""
import ctypes
import hmac
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio

ROOT = studio.ROOT
PROJECT = "signlab-studio-dev"
VERSION = "45.8.2"
DIGEST = "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3"
DOWNLOAD = f"https://github.com/electron/electron/releases/download/v{VERSION}/electron-v{VERSION}-win32-x64.zip"
SERVICES = ("postgres", "api", "worker", "trainer", "studio")
PORTS = {"api": (8000, 8000), "studio": (5180, 80)}
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Problem(Exception):
    pass


def dialog(message, confirm=False):
    return ctypes.windll.user32.MessageBoxW(None, message, "SignLab Studio", 0x124 if confirm else 0x10) == 6


def run(*args, env=None, timeout=25, error="Check Docker Desktop and retry."):
    try:
        p = subprocess.run(args, cwd=ROOT, env=env, timeout=timeout, capture_output=True,
                           stdin=subprocess.DEVNULL, creationflags=FLAGS)
    except PermissionError:
        raise Problem("Permission denied. Use the Windows account that owns Docker Desktop and Studio.")
    except (OSError, subprocess.TimeoutExpired):
        raise Problem(error)
    if p.returncode:
        detail = p.stderr.lower()
        if any(s in detail for s in (b"access is denied", b"permission denied")):
            raise Problem("Access denied. Check Docker Desktop access and profile permissions for this account.")
        if b"no space left" in detail:
            raise Problem("Docker storage is full. Make space without deleting Studio volumes, then retry.")
        raise Problem(error)
    return p.stdout.decode("utf8").strip()


def install_shell():
    folder = studio.PROFILE / ("electron-" + VERSION)
    exe = folder / "electron.exe"
    if not exe.exists():
        if folder.exists():
            raise Problem("Incomplete Electron installation. Restore the pinned runtime before retrying.")
        if not dialog(f"Install Electron {VERSION} from GitHub for this Windows account? "
                      "This one-time download is checked against the approved SHA-256. "
                      "Please allow a few minutes for installation.", True):
            return None
        folder.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=folder.parent) as temp:
            archive = Path(temp) / "runtime.zip"
            with urlopen(DOWNLOAD, timeout=120) as response, archive.open("xb") as output:
                shutil.copyfileobj(response, output)
            with archive.open("rb") as file:
                digest = sha256()
                for chunk in iter(lambda: file.read(1048576), b""):
                    digest.update(chunk)
            if digest.hexdigest() != DIGEST:
                raise Problem("Electron checksum mismatch. Installation stopped. Check the network and retry.")
            with ZipFile(archive) as package:
                package.extractall(Path(temp) / "runtime")
            (Path(temp) / "runtime").rename(folder)
    return exe


def launch():
    if sys.version_info < (3, 11):
        raise Problem("Install Python 3.11 or newer and reopen Studio.")
    if shutil.disk_usage(ROOT).free < 1024**3:
        raise Problem("Studio needs at least 1 GiB of free space. Make space and retry.")
    dist = ROOT / "apps/studio/dist/index.html"
    if not dist.exists():
        if not dialog("Build the Studio interface? First setup needs Node 24, npm and internet access. "
                      "This can take several minutes.", True):
            return
        npm = shutil.which("npm.cmd")
        msg = "Cannot build Studio. Check Node 24, npm, network and checkout permissions."
        if not npm or not run("node", "-v", error=msg).startswith("v24."):
            raise Problem(msg)
        for args in (("ci", "--no-fund", "--no-audit"), ("run", "build")):
            run(npm, "--prefix", "apps/studio", *args, timeout=900, error=msg)
    exe = install_shell()
    if not exe:
        return
    env = {k: v for k, v in os.environ.items() if not k.startswith(("ELECTRON_", "NODE_", "SIGNLAB_"))}
    env["STUDIO_PYTHON"] = str(Path(sys.executable).with_name("python.exe"))
    if os.environ.get("SIGNLAB_INBOX"):
        raise Problem("Private intake is configured. Start Studio outside the intake environment.")
    subprocess.Popen([exe, ROOT / "desktop"], cwd=ROOT, env=env, creationflags=FLAGS)


def check_port(port):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            raise Problem(f"Port {port} is occupied or reserved. Close the conflicting application and retry.")


def engine():
    docker = shutil.which("docker")
    if not docker:
        raise Problem("Install Docker Desktop with Compose v2, start Linux containers and retry.")
    if os.environ.get("DOCKER_HOST") or os.environ.get("SIGNLAB_INBOX"):
        raise Problem("Custom Docker hosts and private inboxes are disabled in desktop mode.")
    endpoint = run(docker, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    if not re.fullmatch(r"npipe:////\./pipe/(docker_engine|dockerDesktopLinuxEngine)", endpoint):
        raise Problem("Select the local Docker Desktop Linux context and retry.")
    if run(docker, "info", "--format", "{{.OSType}}", error="Start Docker Desktop, wait for the engine and retry.") != "linux":
        raise Problem("Switch Docker Desktop to Linux containers and retry.")
    version = run(docker, "compose", "version", "--short", error="Install Docker Compose v2 or newer.")
    match = re.match(r"v?(\d+)\.(\d+)", version)
    if not match or tuple(map(int, match.groups())) < (2, 20):
        raise Problem("Update Docker Desktop to Compose 2.20 or newer.")
    return docker


def inspect_services(docker):
    ids = run(docker, "ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + PROJECT)
    if not ids:
        return {}
    fmt = "{{json .Config.Labels}}|{{.Id}}|{{.State.Status}}|{{json .HostConfig.PortBindings}}|{{json .Mounts}}"
    rows = run(docker, "inspect", "--format", fmt, *ids.splitlines())
    services = {}
    for row in rows.splitlines():
        labels, cid, state, bindings, mounts = row.split("|", 4)
        name = json.loads(labels)["com.docker.compose.service"]
        if name not in (*SERVICES, "migrate") or name in services or not re.fullmatch("[a-f0-9]{64}", cid):
            raise Problem("Unexpected Studio containers. Check the local Compose project before continuing.")
        attached = json.loads(mounts)
        if name in ("worker", "trainer", "api", "postgres"):
            role = ("catalog-data", "/var/lib/postgresql/data") if name == "postgres" else ("job-results", "/results")
            if not any(m.get("Name") == PROJECT + "_" + role[0] and m["Destination"] == role[1]
                       and m["RW"] == (name != "api") for m in attached):
                raise Problem("Missing expected Studio volume or access mode. Restore the original project.")
        if any(m["Type"] != "volume" or m["Name"] not in (PROJECT+"_catalog-data", PROJECT+"_job-results")
               for m in attached):
            raise Problem("Unexpected storage or private intake mount. Return to the regular Studio stack first.")
        expected = {}
        if name in PORTS:
            host, inner = PORTS[name]
            expected = {f"{inner}/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(host)}]}
        if (json.loads(bindings) or {}) != expected:
            raise Problem("Unexpected service binding. Restore the loopback-only Studio ports.")
        services[name] = (cid, state)
    return services


PROBE = """
from importlib.metadata import version
assert version('numpy') == '2.5.2' and version('pydantic') == '2.14.4'
"""
ASSETS = PROBE + """
import os, hashlib, json
from pathlib import Path
from signlab_worker.extraction.runtime import TASK_LOCK
assert version('mediapipe') == '1.0.1' and version('av') == '18.1.0'
pins = [p for p in json.loads(TASK_LOCK.read_bytes())['tasks']
        if p['task_kind'] in ('hand_landmarker','pose_landmarker')]
assert len(pins) == 2
def verified(p):
    path = Path(os.environ['SIGNLAB_RESULTS']) / p['filename']
    return (not path.is_symlink() and path.is_file() and path.stat().st_size == p['size_bytes']
            and 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest() == p['sha256'])
print('ready' if all(map(verified, pins)) else 'missing')
"""


def control(action):
    docker = engine()
    services = inspect_services(docker)
    if action in ("sample", "assets"):
        if "worker" not in services:
            raise Problem("Worker stopped. Reconnect to Studio and retry.")
        run(docker, "exec", services["worker"][0], "python", "-m", "signlab_worker.intake",
            "tasks" if action == "assets" else "prepare-fixtures", timeout=180,
            error="Check the worker, free space and storage permissions. Detector setup also needs internet.")
        if action == "sample":
            return {}
    try:
        env = dict(os.environ, COMPOSE_DISABLE_ENV_FILE="1", SIGNLAB_TOKEN=secrets.token_urlsafe(),
                   SIGNLAB_API_PORT="8000", SIGNLAB_STUDIO_PORT="5180")
        volumes = set(run(docker, "volume", "ls", "--format", "{{.Name}}").splitlines())
        expected = {PROJECT + "_catalog-data", PROJECT + "_job-results"}
        if volumes & expected and not expected <= volumes:
            raise Problem("One Studio volume is missing. Restore both matching volumes before startup.")
        env.update(studio.credentials(studio.PROFILE / "studio-dev.json", PROJECT))
        env.update(studio.job_secrets(env["SIGNLAB_DB_PASSWORD"]))
    except (SystemExit, ValueError, OSError, subprocess.SubprocessError):
        raise Problem("Restore the matching Studio credentials and profile access. Do not reset the database.")
    compose = [docker, "compose", "-p", PROJECT, "-f", "compose.yaml"]
    if action == "stop":
        count = run(docker, "exec", services["postgres"][0], "psql", "-U", "signlab", "-Atc",
                    "SELECT count(*) FROM execution_job WHERE status IN ('running','queued')",
                    error="Cannot confirm job state. Services left running.")
        if count != "0":
            raise Problem("Jobs are active. Let them finish or cancel in Jobs & lineage before stopping.")
        run(*compose, "stop", env=env, timeout=100, error="Could not stop all services. Reconnect to verify.")
        return {}
    if action == "install":
        if services:
            raise Problem("Existing containers detected. Restore the existing project rather than replacing it.")
        for args in (("pull", "postgres"), ("build",)):
            run(*compose, *args, env=env, timeout=2400,
                error="Image setup failed. Check network and Docker disk space, then retry installation.")
    if not services:
        images = run(*compose, "config", "--images", env=env).splitlines()
        run(docker, "image", "inspect", "--format", "{{.Id}}", *images,
            error="Service images are missing. Choose Install service images while online, then retry.")
    present = set(services).intersection(SERVICES)
    if present and present != set(SERVICES):
        raise Problem("Incomplete Studio project. Restore the matching service set before starting.")
    for name, (port, _) in PORTS.items():
        if name not in services or services[name][1] != "running":
            check_port(port)
    if not all(n in services and services[n][1] == "running" for n in SERVICES):
        run(*compose, "up", "-d", "--no-recreate", "--no-build", "--pull", "never", "--wait",
            "--wait-timeout", "120", env=env, timeout=160,
            error="Services could not start. On first use install service images. Otherwise check Docker health and retry.")
        services = inspect_services(docker)
    health = run(docker, "inspect", "--format", "{{.State.Health.Status}}", *(services[n][0] for n in SERVICES))
    for name, status in zip(SERVICES, health.splitlines(), strict=True):
        if status != "healthy":
            raise Problem(f"The {name} service is {status}. Check Docker Desktop and retry.")
    worker = services["worker"][0]
    assets = run(docker, "exec", worker, "python", "-c", ASSETS, error="Restore the pinned extraction worker runtime.")
    run(docker, "exec", services["trainer"][0], "python", "-c", PROBE +
        "assert version('keras') == '3.13.2' and version('tensorflow') == '2.21.0'",
        error="Restore the pinned training worker runtime.")
    end = str(int(time.time()) + 240)
    proof = hmac.digest(env["SIGNLAB_JOBS_TOKEN"].encode(), ("pair/" + end).encode(), "sha256").hex()
    return dict(docker=docker, api=services["api"][0], assets=assets == "ready", code=end+"."+proof)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        try:
            launch()
        except Exception as exc:
            dialog(str(exc) if isinstance(exc, Problem) else "Could not install or open Studio. Check network, disk and profile access.")
    elif sys.argv[1] in ("start", "assets", "sample", "stop", "install") and not sys.stdout.isatty():
        try:
            result = control(sys.argv[1])
        except Exception as exc:
            result = {"error": str(exc) if isinstance(exc, Problem) else "Check Docker, Studio permissions and service versions, then retry."}
        print(json.dumps(result))
