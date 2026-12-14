import { aggregatePass } from "../benchmark/report.mjs";
import { startLocal } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

// Keep real worker transfers and the real React view. Control just the camera source clock,
// pixels and when each landmark reply reaches the application, independent of machine speed.
function installReplay() {
  const video = document.querySelector("video");
  const mirror = document.querySelector(".toolbar button");
  const source = new OffscreenCanvas(640, 480);
  source.getContext("2d").fillRect(0, 0, 640, 480);
  const capture = window.createImageBitmap.bind(window);
  const images = [];
  const active = new Set();
  const replies = [];
  let callback;
  let nextId = 0;
  let renders = 0;
  let requests = 0;
  let delivered = 0;

  function requireState(valid) {
    if (!valid) throw new Error("demo.scheduling.invariant");
  }
  const paint = () => new Promise((resolve) => requestAnimationFrame(resolve));
  async function until(predicate) {
    const deadline = performance.now() + 10000;
    while (!predicate()) {
      requireState(performance.now() < deadline);
      await paint();
    }
  }

  video.requestVideoFrameCallback = (next) => {
    requireState(!callback);
    callback = next;
    return ++nextId;
  };
  video.cancelVideoFrameCallback = (id) => {
    requireState(id === nextId);
    callback = undefined;
  };
  window.createImageBitmap = async (input, ...args) => {
    if (input !== video) return capture(input, ...args);
    const bitmap = await capture(source);
    images.push(bitmap);
    return bitmap;
  };
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      active.add(this);
      this.addEventListener("message", (event) => {
        if (!event.isTrusted || event.data.type !== "frame") return;
        event.stopImmediatePropagation();
        replies.push({ worker: this, data: event.data });
      });
    }
    postMessage(message, transfer) {
      if (message.type === "process-frame") {
        requireState(requests === delivered && transfer.includes(message.frame));
        requests++;
      }
      super.postMessage(message, transfer);
    }
    terminate() {
      requireState(active.delete(this));
      super.terminate();
    }
  };

  async function burst(first, count, pressure) {
    for (let i = first; i < first + count; i++) {
      await until(() => callback);
      const next = callback;
      callback = undefined;
      const before = mirror.getAttribute("aria-pressed");
      if (pressure) mirror.click();
      next(performance.now(), { mediaTime: i / 30, presentedFrames: i + 1 });
      await paint();
      await until(() => callback);
      if (pressure) {
        requireState(before !== mirror.getAttribute("aria-pressed"));
        renders++;
      }
      // A transferred or closed bitmap has zero width. Only the newest may remain pending.
      const pending = images.filter((image) => image.width);
      requireState(pending.length === (i === first ? 0 : 1));
      if (pending.length) requireState(pending[0] === images.at(-1));
    }
    await until(() => replies.length);
  }

  async function release(id) {
    await until(() => replies.length);
    const { worker, data } = replies.shift();
    requireState(!replies.length && data.valid && data.frameId === id);
    const timestampUs = Math.round((id * 1_000_000) / 30);
    requireState(
      data.relativeTimestampUs === timestampUs &&
        data.taskTimestampMs === Math.floor(timestampUs / 1000),
    );
    delivered++;
    worker.dispatchEvent(new MessageEvent("message", { data }));
  }

  window.__schedule = {
    burst,
    release,
    active,
    clean: () =>
      !callback &&
      !replies.length &&
      requests === delivered &&
      images.every((image) => image.width === 0),
    async replay(pressure) {
      for (let first = 0; first < 24; first += 6) {
        await burst(first, 6, pressure);
        await release(first);
        await release(first + 5);
      }
      return renders;
    },
  };
}

async function begin(page) {
  await page.reload();
  await waitMode(page, "Recognition");
  await page.evaluate(installReplay);
  await start(page);
  await page.getByTestId("phase").filter({ hasText: "Ready" }).waitFor();
}

async function end(page) {
  await stop(page);
  await page.waitForFunction(() => !window.__schedule.active.size);
  check(await page.evaluate(() => window.__schedule.clean()), "demo.scheduling.leak");
}

await run(
  "scheduling",
  () => startLocal({ benchmark: true, profile: true }),
  async ({ page, server, step }) => {
    check(server.recognition, "demo.verifiedAssets.required");
    await page.goto(server.origin);
    await waitMode(page, "Recognition");
    for (const pressure of [false, true]) {
      const mode = pressure ? "render pressure" : "idle";
      step(mode);
      await begin(page);
      const renders = await page.evaluate((load) => window.__schedule.replay(load), pressure);
      await page.evaluate(() => window.__signlabBenchmark.drain());
      await end(page);
      const { frames, timingMs, gestures, longTasks } = aggregatePass(
        await page.evaluate(() => window.__signlabBenchmark.finish()),
      );
      check(
        renders === (pressure ? 24 : 0) &&
          frames.source === 24 &&
          frames.processed === 8 &&
          frames.replaced === 16 &&
          frames.largeGaps === 4 &&
          timingMs.pose.max === 0 &&
          !frames.invalid &&
          !gestures.requested,
        "demo.scheduling.accounting",
      );
      console.log({
        mode,
        renders,
        processed: frames.processed,
        replaced: frames.replaced,
        longTasks,
        workerMs: timingMs.worker,
        handMs: timingMs.hand,
        poseMs: timingMs.pose,
        transportWithInjectedDelayMs: timingMs.transport,
      });
    }

    step("rapid restart with active and pending frames");
    await begin(page);
    await page.evaluate(() => window.__schedule.burst(0, 2, true));
    await stop(page);
    await start(page, 1);
    const phase = page.getByTestId("phase");
    await phase.filter({ hasText: "Ready" }).waitFor();
    await page.evaluate(() => window.__schedule.release(0));
    check((await phase.textContent()) === "Ready", "demo.scheduling.stale");
    await page.evaluate(async () => {
      await window.__schedule.burst(0, 1, false);
      await window.__schedule.release(0);
    });
    await phase.filter({ hasText: "Watching" }).waitFor();
    await end(page);
  },
);
