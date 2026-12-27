# SignLab Studio

Studio is the private workspace for preparing data, training models and comparing results.

| Task                                                      | Guide                                                                                     |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Run the full workspace with its API, database and workers | [Run the private Studio stack](../../docs/how-to/run-the-private-stack.md)                |
| Open it as a Windows app                                  | [Run Studio as a Windows desktop app](../../docs/how-to/run-the-desktop-app.md)           |
| Learn the seven stages                                    | [Run your first Studio experiment](../../docs/tutorials/first-studio-experiment.md)       |
| Try other plans, models and seeds                         | [Change and compare experiments](../../docs/how-to/change-an-experiment.md)               |
| Follow or cancel a job                                    | [Monitor and recover jobs](../../docs/how-to/monitor-and-recover-jobs.md)                 |
| Browse the finished studies                               | [Explore the study results](../../docs/how-to/explore-study-results.md)                   |
| Edit a feature plan                                       | [Build a feature batch](../../docs/how-to/build-feature-batches.md#edit-a-plan-in-studio) |

## Run the interface alone

Use this for frontend work, feature plans and the finished studies. It cannot run jobs, and it uses
the same port as the full stack. With Node 24.20.0 and npm 11.19.0, run these from `apps/studio`.

```sh
npm ci
npm run dev
```

Visit [http://127.0.0.1:5180](http://127.0.0.1:5180). After installation, editing and preview
inspection work offline. The browser loads no ML runtime and sends no recordings or landmarks.

The [camera tools](../../docs/how-to/enable-local-recognition.md) run separately at port 4176.

## Checks

Run these commands from `apps/studio`. The browser test serves the built app on loopback.

```sh
npm ci
npm run format:check
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
```

Vitest compares every preset with
[generated Python layouts](../../packages/contracts/features/layouts.json) and exercises invalid
geometry, preview mismatches and version history. The Chromium test checks export, preview import,
persistence, mobile width and accessibility using synthetic counts. The results tests reconcile all
21 runs and 469 epochs. Chromium also checks keyboard controls, narrow screens, refresh, draft
preservation, hidden network requests and switching panels during a delayed chart load.
