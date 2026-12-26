const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const { createServer } = require("node:http");
const { createCameraTools, probe } = require("./camera.cjs");

test("the camera probe rejects other services and redirects", async (t) => {
  const server = createServer((req, res) => {
    assert.equal(req.method, "HEAD");
    if (req.url === "/redirect") res.writeHead(302, { Location: "/preview" });
    else if (req.url !== "/")
      res.setHeader("X-SignLab-Camera", req.url.slice(1));
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  for (const mode of ["preview", "recognition"])
    assert.equal(await probe(url + "/" + mode), mode);
  for (const path of ["/", "/redirect", "/unknown"])
    assert.equal(await probe(url + path), "conflict");
});

test("check never launches, concurrent starts share one host, and only owned tools stop", async () => {
  let mode = "offline";
  let starts = 0;
  let stops = 0;
  const host = new EventEmitter();
  host.kill = () => {
    stops++;
    host.emit("close");
  };
  const tools = createCameraTools(
    assert.fail,
    async () => mode,
    () => {
      starts++;
      setImmediate(() => {
        mode = "preview";
        host.emit("message", "ready");
      });
      return host;
    },
  );
  assert.equal(await tools.run("check"), "offline");
  assert.equal(starts, 0);
  assert.deepEqual(
    await Promise.all([tools.run("start"), tools.run("start")]),
    ["preview", "preview"],
  );
  assert.equal(starts, 1);
  tools.stop();
  assert.equal(await tools.run("start"), "preview");
  tools.stop();
  assert.equal(stops, 1);
});

test("open checks the current mode and passes only fixed camera URLs to the browser", async () => {
  let mode = "preview";
  const urls = [];
  const tools = createCameraTools(
    (url) => urls.push(url),
    async () => mode,
    assert.fail,
  );
  for (const action of ["accuracy", "replay", "live", "sessions", "guide"])
    await tools.run(action);
  mode = "recognition";
  await tools.run("accuracy");
  await tools.run("replay");
  mode = "offline";
  await tools.run("live");
  mode = "conflict";
  await tools.run("start");
  await tools.run("guide");
  await assert.rejects(tools.run("https://example.org"), /Unknown/);
  assert.deepEqual(
    urls,
    ["", "#/sessions", "#/guide", "#/accuracy", "#/replay"].map(
      (p) => "http://127.0.0.1:4176/" + p,
    ),
  );
});

test("failed startup can be retried and missing dependencies are distinguished", async () => {
  let installed = false;
  const tools = createCameraTools(
    assert.fail,
    async () => "offline",
    () => {
      if (!installed) return null;
      const host = new EventEmitter();
      setImmediate(() => host.emit("close"));
      return host;
    },
  );
  assert.equal(await tools.run("start"), "missing");
  installed = true;
  assert.equal(await tools.run("start"), "failed");
});
