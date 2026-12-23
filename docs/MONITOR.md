# Jobs & lineage

Studio shows [extraction and registration](INTAKE.md) alongside recorded synthetic work from [the queue](JOBS.md). A job belongs to an
experiment revision. A training job also references one seed-specific run. Failures and
reclaims add attempts to that job. Only the fenced success transaction registers a receipt.
Intake counts checked clips. The synthetic check counts adjacent sample differences. They never assert model quality,
training progress or successful publication.

## Try a genuine synthetic check

Use the [private stack](STACK.md) from the repository root with Linux containers.
The standalone Vite server supports plans and results without the monitoring proxy.

```powershell
python tools/studio.py
python tools/studio.py pair
```

1. Open [Jobs & lineage](http://127.0.0.1:5180/#jobs) on this computer. Paste the
   five-minute pairing code. Keep it private. The 12-hour browser session is tied to
   this stack. Use the same loopback hostname when returning.
2. Choose **Run synthetic check** once. The request processes 61 generated integers
   into 60 differences. The worker deliberately waits 500 ms per difference to
   make the execution observable. No camera, dataset or ML runtime is involved.
3. Refresh while running. The selected job UUID stays in the hash. **Activity** shows
   the last sample and transitions. **All events** expands the retained progress window.
   **Lineage & identifiers** shows the experiment, revision, job, optional training
   run and final verified receipt digest. Attempt UUIDs are separate.
4. Use the browser's offline mode for a few seconds. Live updates stop and the previous
   confirmation remains visible. An offline reload can open the cached application shell
   after initial pairing. It waits for fresh authorized data. Restore connectivity and
   observe the counter catch up. If streaming is unavailable, **Polling** appears.
5. Close the tab. Return through the same link after the worker finishes. Check the
   recorded terminal event and output ID. Start another check only if you want to try
   **Cancel job** and **Confirm cancellation**. A cancellation leaves no published result.

Only explicit operator actions can submit or cancel. A lost submission reply exposes
**Check submission**, which reuses the pending key in the current tab. Reopening the
monitor reads the last job or recent history. It never retries a POST automatically.
An expired session requires pairing again. Stop with `python tools/studio.py down`.
Keep both existing named volumes and the external profile.

## Boundaries

- The loopback Studio container proxies only `/monitor/` to FastAPI with buffering off.
  A same-origin browser request and a signed, path-scoped HttpOnly SameSite=Strict cookie
  are required. Writes also check the origin. No database credential, operator token,
  worker token or pairing code enters the built application, URL or local storage.
  Keep this trusted local deployment off public networks. It has no multi-user ACLs.
- The monitor lists the latest 12 jobs, can start the fixed synthetic check and can
  cancel a selected job. The worker and catalog tokens cannot read the event API.
  The existing operator and worker routes retain their independent authorization.
- The browser remembers a selected UUID. After successful connection the offline shell
  caches only the static entry document, scripts and styles. It excludes API responses,
  credentials and job data. Existing plans and study views remain independently usable.
- Worker payloads use [signlab-progress/1](../packages/contracts/src/signlab_contracts/jobs.py).
  A token and two bounded integer counts are the only data fields. The total must match
  the pinned input. Duplicate counts are harmless. Regressions, stale tokens and expired
  leases fail. Reports cannot renew ownership, revive a cancelled job or change its outcome.
  No paths, participant labels, logs or raw exceptions enter the progress protocol.

## Replay contract

Use the existing jobs operator bearer token for `GET /jobs/{id}/events`, or the paired
browser session for `GET /monitor/jobs/{id}/events`. Both read the same PostgreSQL
snapshot. Supply `?after=N` for events strictly after a per-job sequence. Add
`stream=true` to receive Server-Sent Events. A valid `Last-Event-ID` takes precedence.
Negative, malformed or unsafe cursors return 422.

| Cursor | Response |
| --- | --- |
| Omitted, beyond the head or behind retained history | Replace the window with a bounded replay and current state. `reset` is true. |
| Already at the head | Current state with an empty delta. |
| Within the retained window | Ordered events newer than the cursor, with the current state and pruning watermark. |

[Migration 006](../packages/storage/migrations/006_job_progress.sql) keeps all immutable
lifecycle rows, including the outcome of each attempt, separately from the latest
16 progress samples per job. The job lock serializes both event sources. A single
snapshot contains at most 23 events. Only the dispatcher can execute the new functions.
Restoration compares the new progress table along with the original application tables.

Every SSE message contains a `signlab-events/1` batch and an ID equal to its committed
head. The API queries at most twice per second per live stream and releases its database
connection between batches. An unchanged active job gets a snapshot approximately every
four seconds. Streams close on terminal state or after about one minute for reauthorization.
The browser limits updates to four renders per second, validates order and rejects
unverified success. After a stream error or nine seconds of silence, reads switch to
1.5-second polling intervals. After three successful polls Studio tries streaming again.
Inputs retain the 4096-byte request cap. Studio rejects stream messages over 16,384
characters. The verification checks the 16 KiB wire budget on the synthetic responses.
An expired lease bars writes even while waiting for a poller to reclaim the job.

## Verification

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

The isolated rehearsal needs Node, npm and Chromium for the browser portion. It installs
the locked Studio test dependencies in a temporary folder and uses an installed
`google-chrome` or downloads Playwright Chromium. GitHub Actions enables this exercise
automatically. [Database checks](../tests/catalog_monitor.py) race and interrupt work,
verify independent API processes, saturate retention, test bearer boundaries and exercise
cursor recovery. [Playwright](../apps/studio/browser/monitor.mjs) uses the shipped Studio
build, including browser offline mode, reloads, API restart, forced polling and returning
after completion. Its evidence contains only generated synthetic identifiers, counters,
transition times and receipt digests.

Windows Docker Desktop was unavailable on the development host. Linux CI exercises
the live services. The development session is loopback-only. Managed training, independent evaluation and research recovery remain separate.
