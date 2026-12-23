const test = require("node:test");
const assert = require("node:assert/strict");
const { allowed } = require("./transport.cjs");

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
