# Replay a reviewed session

Score the installed models on a development session you have already
[recorded, annotated and checked](record-and-annotate-sessions.md).

From `apps/demo` with local assets installed, run the first session with one model or all three.

```sh
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --model=desktop-dense --paired
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --models
```

`--paired` repeats the same source with the same model. It requires a complete first pass.
`--models` runs each installed model in isolation. Check each score's `sourceFrameRate` and
`coverage.complete` before comparing results. A lost callback stays missing. The scorer uses
the next source frame boundary for an exclusive clip end and allows one source frame of drift
for paired agreement (33,334 µs at 30 FPS, 50,000 µs at 20 FPS). The browser camera target
remains 30 FPS even when replaying historical material. Keep all reports private until reviewed.
