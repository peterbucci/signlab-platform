const { spawn, execFile } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { promisify } = require("node:util");
const relay = readFileSync(path.join(__dirname, "relay.py"), "utf8");
const runner = path.resolve(__dirname, "../tools/desktop.py");
const execute = promisify(execFile);

async function control(action) {
  const { stdout } = await execute(
    process.env.STUDIO_PYTHON,
    ["-I", runner, action],
    { windowsHide: true, timeout: action === "install" ? 3000000 : 360000 },
  );
  return JSON.parse(stdout);
}

// Never send the owner code or the session to a process listening on a host port.
// Metadata is one line followed by the real FastAPI body, including SSE.
async function exchange({ docker, api }, message, signal) {
  const child = spawn(
    docker,
    ["exec", "-i", api, "python", "-I", "-u", "-c", relay],
    { windowsHide: true, signal, stdio: ["pipe", "pipe", "ignore"] },
  );
  child.on("error", () => child.stdout.destroy(new Error("API disconnected")));
  child.stdin.on("error", () => child.kill());
  child.stdin.end(JSON.stringify(message));
  const chunks = child.stdout[Symbol.asyncIterator]();
  let header = Buffer.alloc(0);
  while (header.length < 4096) {
    const { value, done } = await chunks.next();
    if (done) break;
    const newline = value.indexOf(10);
    if (newline === -1) {
      header = Buffer.concat([header, value]);
      continue;
    }
    const meta = JSON.parse(
      Buffer.concat([header, value.subarray(0, newline)]).toString(),
    );
    async function* body() {
      try {
        if (value.length > newline + 1) yield value.subarray(newline + 1);
        yield* chunks;
      } finally {
        child.kill();
      }
    }
    return {
      ...meta,
      body: Readable.toWeb(Readable.from(body(), { objectMode: false })),
    };
  }
  child.kill();
  throw Error("API unavailable");
}

let connection, pending;
async function connect(action = "start") {
  if (pending) return pending;
  pending = (async () => {
    const config = await control(action);
    if (config.error) return { error: config.error };
    const auth = await exchange(
      config,
      { path: "/monitor/session", body: JSON.stringify({ code: config.code }) },
      AbortSignal.timeout(15000),
    );
    await auth.body.cancel();
    if (
      auth.status !== 200 ||
      !/^signlab_monitor=\d{10}\.[a-f0-9]{64}$/.test(auth.session)
    )
      return {
        error:
          "Studio could not authenticate. Check the system clock and matching account credentials.",
      };
    connection = {
      api: config.api,
      docker: config.docker,
      cookie: auth.session,
      renew: Date.now() + 11 * 3600000,
    };
    return { assets: config.assets };
  })();
  try {
    return await pending;
  } finally {
    pending = undefined;
  }
}

function allowed(url, method) {
  return (
    url.protocol === "signlab:" &&
    url.host === "studio" &&
    !url.username &&
    !url.password &&
    /^\/monitor\/(?!session(?:\/|$))[a-z0-9_/-]+$/i.test(url.pathname) &&
    ["GET", "POST"].includes(method)
  );
}

async function monitor(req, url) {
  if (!allowed(url, req.method) || !connection)
    return new Response(null, { status: 403 });
  const body = req.method === "POST" ? await req.text() : null;
  if (body && Buffer.byteLength(body) > 65536)
    return new Response(null, { status: 413 });
  if (connection.renew <= Date.now() && (await connect()).error)
    throw Error("Renewal failed");
  const send = () =>
    exchange(
      connection,
      {
        path: url.pathname + url.search,
        body,
        key: req.headers.get("idempotency-key"),
        cookie: connection.cookie,
      },
      req.signal,
    );
  let reply = await send();
  // 401 is raised by the session dependency before a handler can write.
  // Never replay an ambiguous network failure.
  if (reply.status === 401) {
    await reply.body.cancel();
    if ((await connect()).error) throw Error("Renewal failed");
    reply = await send();
  }
  if (reply.status === 401 || (reply.status >= 300 && reply.status < 400)) {
    await reply.body.cancel();
    return new Response(null, { status: 503 });
  }
  return new Response(reply.body, {
    status: reply.status,
    headers: {
      "Content-Type": reply.stream ? "text/event-stream" : "application/json",
      "Cache-Control": "no-store",
    },
  });
}
module.exports = { connect, control, monitor, allowed };
