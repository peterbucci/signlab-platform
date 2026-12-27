# Run the private Studio stack

This starts Studio, the API, PostgreSQL and two workers on your computer with Docker. For a window that
starts and signs in by itself on Windows, see
[Run Studio as a Windows desktop app](run-the-desktop-app.md).

## Start

You need Python 3.10+ and Docker with Compose v2 and Linux containers. There is no separate npm or
PostgreSQL step.

1. In your usual terminal, check that Docker answers. Continue when it prints `linux` and a version. If
   not, see [Fix a failed start](#fix-a-failed-start).

   ```powershell
   docker compose version
   docker info --format '{{.OSType}} {{.ServerVersion}}'
   ```

2. Stop any dev server on ports 5180 and 8000, including a standalone Studio editor.
3. From the repository root, start the stack.

   ```powershell
   python tools/studio.py
   ```

The first build needs network access for base images and locked packages, including TensorFlow. The
launcher waits for all five health checks and returns with the containers running. It resumes queued
work and never scans a source folder. A private folder is mounted only when `SIGNLAB_INBOX` is set, so
use a terminal without it unless you are
[offering reviewed recordings](use-reviewed-sources.md#offer-private-recordings-to-studio).

## Check that it is running

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/health'
docker ps --filter 'label=com.docker.compose.project=signlab-studio-dev' --format 'table {{.Names}}\t{{.Status}}'
```

Expect `api` and `postgres` to read `ok` and five healthy containers: `studio`, `api`, `postgres`,
`worker` and `trainer`. The migration container exits after setup.

## Connect a browser

Run `python tools/studio.py pair` in an interactive terminal. Open
[Studio](http://127.0.0.1:5180/#experiments) and paste the code within five minutes. Then follow
[your first Studio experiment](../tutorials/first-studio-experiment.md).

The **Camera lab** tools run separately on port 4176. To start them, see
[Turn on local recognition](enable-local-recognition.md).
[#87](https://github.com/peterbucci/signlab-platform/issues/87) owns bringing them into Studio.

## Stop

`python tools/studio.py down` stops the stack. Starting again keeps the catalog, queued jobs and outputs.

Keep the `signlab-studio-dev_catalog-data` and `signlab-studio-dev_job-results` volumes together with the
credentials profile. [Back up the catalog](back-up-the-catalog.md) before an upgrade.

## Fix a failed start

| Symptom | Next step |
| --- | --- |
| Docker reports access denied | Try your regular, non-admin terminal. Check the signed-in Docker Desktop user, `docker context show` and the selected Linux engine. Do not change permissions or reset Docker to diagnose it. |
| Engine offline or pipe missing | Start Docker Desktop and wait for the Linux engine before running Python. |
| Port in use, or the editor loads without jobs | Look for another server on 5180 or 8000 and stop only that one. `docker compose ls` lists running projects. The standalone editor cannot run jobs. |
| A health check fails | Inspect the container status in Docker Desktop, correct the cause and run the launcher again. |
| `Catalog volume exists` | Stop. Restore the matching profile from your backup, on Windows at `%LOCALAPPDATA%\SignLab\studio-dev.json`. Do not recreate it, remove volumes or post secrets. |

Never reset the database, results volume or credentials to work around an access error.

## Related

- [Services, limits and settings](../reference/commands.md#private-stack-services)
- [Run the isolated stack check](run-checks.md#private-studio-stack)
