const { fork } = require("node:child_process");
const { existsSync } = require("node:fs");
const { request } = require("node:http");
const path = require("node:path");

const origin = "http://127.0.0.1:4176/";
const routes = new Map([
  ["live", ""],
  ["accuracy", "#/accuracy"],
  ["sessions", "#/sessions"],
  ["replay", "#/replay"],
  ["guide", "#/guide"],
]);

// Only the local recognition server advertises these modes. Never follow redirects.
function probe(url = origin) {
  return new Promise((resolve) => {
    const req = request(
      url,
      {
        method: "HEAD",
        agent: false,
        signal: AbortSignal.timeout(1800),
      },
      (res) => {
        res.resume();
        const mode = res.headers["x-signlab-camera"];
        resolve(
          res.statusCode === 200 &&
            (mode === "preview" || mode === "recognition")
            ? mode
            : "conflict",
        );
      },
    );
    req.on("error", (e) =>
      resolve(e.code === "ECONNREFUSED" ? "offline" : "conflict"),
    );
    req.end();
  });
}

function launch() {
  if (!existsSync(path.join(__dirname, "../apps/demo/node_modules/vite")))
    return null;
  return fork(path.join(__dirname, "camera-host.mjs"), [], {
    cwd: path.join(__dirname, "../apps/demo"),
    execArgv: [],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
  });
}

function createCameraTools(open, check = probe, spawn = launch) {
  let child;
  let pending;
  function start() {
    if (pending) return pending;
    if (child) return Promise.resolve("failed");
    pending = new Promise((resolve) => {
      const host = spawn();
      if (!host) return resolve("missing");
      child = host;
      const timer = setTimeout(() => {
        host.kill();
        resolve("failed");
      }, 60000);
      host.once("message", () => {
        clearTimeout(timer);
        resolve(check());
      });
      host.once("error", () => resolve("failed"));
      host.once("close", () => {
        clearTimeout(timer);
        if (child === host) child = undefined;
        resolve("failed");
      });
    })
      .catch(() => "failed")
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  return {
    stop() {
      child?.kill();
    },
    async run(action) {
      if (action !== "check" && action !== "start" && !routes.has(action))
        throw Error("Unknown camera action");
      const mode = await (pending ?? check());
      if (action === "start" && mode === "offline") return start();
      if (mode !== "recognition" && mode !== "preview") return mode;
      if (mode === "preview" && (action === "accuracy" || action === "replay"))
        return mode;
      if (routes.has(action)) await open(origin + routes.get(action));
      return mode;
    },
  };
}

module.exports = { createCameraTools, probe };
