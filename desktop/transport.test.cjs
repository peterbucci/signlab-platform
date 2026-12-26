const test = require("node:test");
const assert = require("node:assert/strict");
const { allowed } = require("./transport.cjs");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("restrict desktop routing to same-origin monitor data", () => {
  const base = "signlab://studio/";
  assert.ok(allowed(new URL("monitor/jobs/abc-123?stream=true", base), "GET"));
  assert.ok(allowed(new URL("monitor/experiments", base), "POST"));
  for (const path of [
    "monitor/session",
    "monitor/session/",
    "monitor/%73ession",
    "monitor/../queue",
    "monitor/jobs/../session",
    "monitor/jobs%2F..%2Fsession",
    "queue/offer",
    "catalog/runs",
    "http://studio/monitor/jobs",
    "signlab://other/monitor/jobs",
    "signlab://studio:123/monitor/jobs",
  ])
    assert.equal(allowed(new URL(path, base), "POST"), false, path);
  assert.equal(allowed(new URL("monitor/jobs", base), "DELETE"), false);
});

test("the native sample command exposes only a payload-free callback and unsubscribe", () => {
  let bridge;
  const listeners = new Map();
  vm.runInNewContext(readFileSync(path.join(__dirname, "preload.cjs"), "utf8"), {
    require(name) {
      assert.equal(name, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(key, value) {
            assert.equal(key, "signlabDesktop");
            bridge = value;
          },
        },
        ipcRenderer: {
          on: (event, listener) => listeners.set(event, listener),
          removeListener(event, listener) {
            assert.equal(listeners.get(event), listener);
            listeners.delete(event);
          },
        },
      };
    },
  });
  let requests = 0;
  const unsubscribe = bridge.onSampleRequested((...args) => {
    assert.equal(args.length, 0, "Do not expose Electron's event or payload");
    requests++;
  });
  assert.equal(requests, 0);
  assert.deepEqual([...listeners.keys()], ["create-sample-experiment"]);
  listeners.get("create-sample-experiment")({ sender: "not exposed" }, "ignored");
  assert.equal(requests, 1);
  unsubscribe();
  assert.equal(listeners.size, 0);
});
