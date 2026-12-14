// Playwright-only instrumentation. Never imported by the production app.
import { chromium } from "playwright";

function observeCamera(canvasOnly) {
  const media = navigator.mediaDevices;
  if (canvasOnly && (!media || !media.getUserMedia)) return;
  // Firefox and WebKit do not share Chromium's simulated camera switches.
  // In canvas mode never grant permission, open native devices or read device labels.
  function drawStream() {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(20);
    let n = 0;
    const interval = setInterval(() => {
      if (!stream.active) return clearInterval(interval);
      ctx.fillStyle = n++ % 2 ? "#253545" : "#354555";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }, 50);
    return stream;
  }
  const capture = canvasOnly ? drawStream : media.getUserMedia.bind(media);
  if (canvasOnly) media.enumerateDevices = async () => [];
  const camera = { calls: 0, tracks: [], deny: false, audio: false };
  window.__camera = camera;

  media.getUserMedia = async (constraints) => {
    camera.calls++;
    if (constraints.audio !== false) camera.audio = true;
    if (camera.deny) throw new DOMException("Synthetic denial", "NotAllowedError");
    const stream = await capture(constraints);
    camera.tracks.push(...stream.getTracks());
    return stream;
  };
}

export function check(condition, code) {
  if (!condition) throw new Error(code);
}

export async function createCheckedContext(browser, server, canvasOnly = false) {
  const context = await browser.newContext({
    permissions: canvasOnly ? [] : ["camera"],
    serviceWorkers: "block",
  });
  const allowed = new Set(server.paths);
  const traffic = { forbidden: 0, requests: 0, errors: 0, interceptOnce: new Map() };
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname + url.search;
    if (
      request.method() !== "GET" ||
      request.postDataBuffer() ||
      url.origin !== server.origin ||
      !allowed.has(path)
    ) {
      traffic.forbidden++;
      return route.abort();
    }
    traffic.requests++;
    const handler = traffic.interceptOnce.get(path);
    if (handler) {
      traffic.interceptOnce.delete(path);
      return handler(route);
    }
    return route.continue();
  });
  await context.routeWebSocket("**/*", (socket) => {
    traffic.forbidden++;
    return socket.close();
  });
  await context.addInitScript(observeCamera, canvasOnly);
  return { context, traffic };
}

// Keep failures actionable without copying local paths, URLs or candidate inputs to CI logs.
export async function run(name, prepare, exercise) {
  let server;
  let browser;
  let stage = "setup";
  try {
    server = await prepare();
    stage = "chromium.launch";
    browser = await chromium.launch({
      headless: true,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    const { context, traffic } = await createCheckedContext(browser, server);
    const page = await context.newPage();
    page.on("pageerror", () => traffic.errors++);
    page.setDefaultTimeout(12000);
    await exercise({
      page,
      server,
      traffic,
      step: (value) => {
        stage = value;
      },
    });
    check(traffic.interceptOnce.size === 0, "demo.network.missing");
    check(traffic.requests > 0 && traffic.forbidden === 0, "demo.network.forbidden");
    check(traffic.errors === 0, "demo.browser.uncaught");
    console.log("PASS " + name + " — Chromium " + browser.version() + ", 0 prohibited requests.");
  } catch (error) {
    const reason = /^demo\.[a-zA-Z._]+$/.test(error.message) ? error.message : error.name;
    console.error("FAIL " + name + " at " + stage + " (" + reason + ")");
    process.exitCode = 1;
  } finally {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  }
}

const startButton = (page) => page.getByRole("button", { name: "Start camera", exact: true });
export async function waitMode(page, mode) {
  await page.getByTestId("mode").filter({ hasText: mode }).waitFor();
  check((await page.getByTestId("mode").textContent()).trim() === mode, "demo.mode.wrong");
}

export async function start(page, previousCalls = 0) {
  check(
    (await page.evaluate(() => window.__camera.calls)) === previousCalls,
    "demo.camera.automatic",
  );
  await startButton(page).click();
  await page.waitForFunction(() => {
    const track = window.__camera.tracks.at(-1);
    return (
      track?.readyState === "live" &&
      track.kind === "video" &&
      document.querySelector("video")?.videoWidth > 0
    );
  });
  check(await page.evaluate(() => !window.__camera.audio), "demo.camera.audio");
  check(
    (await page.evaluate(() => window.__camera.calls)) === previousCalls + 1,
    "demo.camera.repeated",
  );
}

export async function stop(page, viaNavigation = false) {
  if (viaNavigation) {
    await page.getByRole("link", { name: "Guide", exact: true }).click();
    await page.waitForURL("**/#/guide");
  } else {
    await page.getByRole("button", { name: "Stop camera", exact: true }).click();
    await startButton(page).waitFor();
  }
  await page.waitForFunction(
    () =>
      window.__camera.tracks.length > 0 &&
      window.__camera.tracks.every((t) => t.readyState === "ended"),
  );
}
