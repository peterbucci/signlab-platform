import assert from "node:assert/strict";
import { mkdir, mkdtemp, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import axe from "axe-core";
import { chromium } from "playwright";
import { candidate, inspect, inventory, stage } from "../scripts/sitePackage.mjs";
import { startLocal } from "../scripts/local.mjs";
import { waitMode } from "./checks.mjs";
import { checkHost, host, rollback } from "./releaseHost.mjs";

const routes = ["Overview", "Studio", "Demo", "Engineering", "Research", "About"];

async function visit(browser, server, files, evidence, width) {
  // Separate cold contexts prevent hash-only navigation from hiding broken direct links.
  for (const name of routes) {
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width, height: 900 },
      hasTouch: width < 500,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const path = name === "Overview" ? "" : name.toLowerCase();
    page.setDefaultTimeout(8000);
    const requests = [];
    let forbidden = 0;
    context.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.origin !== server.origin ||
        url.search ||
        request.method() !== "GET" ||
        !["document", "script", "stylesheet"].includes(request.resourceType()) ||
        !files.has(url.pathname === "/" ? "/index.html" : url.pathname)
      )
        forbidden++;
      requests.push(url.pathname);
    });
    for (const event of ["pageerror", "worker", "websocket", "requestfailed"])
      page.on(event, () => forbidden++);
    await page.addInitScript({ content: axe.source });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined });
      window.addEventListener("securitypolicyviolation", () => (window.policyFailure = true));
    });
    const response = await page.goto(server.origin + "/#/" + path);
    assert.equal(response.status(), 200);
    assert.match(response.headers()["permissions-policy"], /camera=\(\)/);
    assert.match(response.headers()["content-security-policy"], /connect-src 'none'/);
    const active = page.locator('nav a[aria-current="page"]');
    await active.filter({ hasText: name }).waitFor({ state: "attached" });
    assert.deepEqual(
      requests.slice().sort(),
      ["/", ...[...files.keys()].filter((k) => k.startsWith("/assets/"))].sort(),
    );
    await page.reload();
    await active.filter({ hasText: name }).waitFor({ state: "attached" });
    assert.equal(await page.locator("main h1").count(), 1);
    assert.equal(
      await page.locator("video, audio, iframe, input[type=file], a[download]").count(),
      0,
    );
    assert.ok(
      await page.evaluate(
        () =>
          isSecureContext &&
          !window.policyFailure &&
          !("__signlabBenchmark" in window) &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const violations = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        })
      ).violations.map((v) => v.id),
    );
    assert.deepEqual(violations, []);
    await page.screenshot({
      path: join(evidence, (path || "overview") + "-" + width + ".png"),
      fullPage: true,
    });
    await page.keyboard.press("Tab");
    await page.locator("a.skip:focus-visible").waitFor();
    await page.keyboard.press("Enter");
    await page.locator("main:focus").waitFor();
    const count = requests.length;
    await context.setOffline(true);
    if (name === "Demo") {
      await page.getByRole("button", { name: "Move", exact: true }).press("Enter");
      assert.equal(await page.getByRole("slider").inputValue(), "3.1");
    }
    if (name === "Studio") {
      await page.getByRole("button", { name: "Check the camera" }).press("Enter");
      await page.getByRole("status").filter({ hasText: "Recording" }).waitFor();
    }
    if (name === "Research") {
      await page.getByRole("button", { name: "Full set" }).press("Space");
      await page.getByRole("heading", { name: "694 total clips" }).waitFor();
    }
    await page.getByRole("link", { name: "SignLab home" }).click();
    await page.getByRole("link", { name: "Try the landmark demo", exact: true }).click();
    await page.getByRole("button", { name: "Play illustration" }).click();
    await page.waitForFunction(() => Number(document.querySelector("input").value) > 0);
    assert.equal(requests.length, count);
    assert.equal(forbidden, 0);
    await context.close();
    console.log("PASS HTTPS", name, width);
  }
}

async function checkCache(browser, server) {
  // Playwright routing disables the real browser cache. Use server observations here.
  const page = await browser.newPage();
  await page.goto(server.origin + "/#/research");
  await page.locator(".study-chart").waitFor();
  const start = server.requests.length;
  await page.goto("about:blank");
  await page.goto(server.origin + "/#/about");
  await page.locator("main h1").waitFor();
  const seen = server.requests.slice(start);
  assert.ok(seen.includes("/index.html") && !seen.some((p) => p.startsWith("/assets/")));
  return page;
}

// Exercise the existing local launcher on a different origin, with no installed assets.
// A failed optional session must never be needed to reach the public illustration.
async function optional(browser, server) {
  const empty = await mkdtemp(join(tmpdir(), "sl-empty-"));
  let local;
  try {
    local = await startLocal({ comparisonRoot: empty, taskRoot: empty });
    assert.equal(local.recognition, false);
    for (const denied of [true, false]) {
      const page = await browser.newPage({ serviceWorkers: "block" });
      page.setDefaultTimeout(8000);
      let blocked = 0;
      await page.route("**/*", (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (
          req.method() === "GET" &&
          !url.search &&
          ((url.origin === local.origin && local.paths.includes(url.pathname)) ||
            (url.origin === server.origin &&
              (url.pathname === "/" || url.pathname.startsWith("/assets/"))))
        )
          return route.continue();
        blocked++;
        return route.abort();
      });
      await page.addInitScript((deny) => {
        window.calls = 0;
        Object.defineProperty(navigator, "mediaDevices", {
          value: deny
            ? {
                getUserMedia: async () => {
                  window.calls++;
                  throw new DOMException("Fixture", "NotAllowedError");
                },
              }
            : undefined,
        });
      }, denied);
      await page.goto(local.origin);
      await waitMode(page, "Preview only");
      assert.equal(await page.evaluate(() => window.calls), 0);
      if (denied) await page.getByRole("button", { name: "Start camera", exact: true }).click();
      await page
        .getByText(denied ? /camera permission was denied/i : /does not provide camera access/i)
        .first()
        .waitFor();
      assert.equal(await page.evaluate(() => window.calls), Number(denied));
      await page.goto(server.origin + "/#/demo");
      await page.getByRole("button", { name: "Play illustration" }).click();
      await page.waitForFunction(() => Number(document.querySelector("input").value) > 0);
      assert.equal(await page.evaluate(() => window.calls), 0);
      assert.equal(blocked, 0);
      await page.close();
    }
  } finally {
    await local?.close();
    await rmdir(empty);
  }
}

const { values } = parseArgs({
  options: { output: { type: "string" }, inspect: { type: "string" } },
});
if (values.inspect) {
  assert.ok(!values.output);
  await inspect(values.inspect);
  console.log("PASS verified release directory");
} else {
  const output = values.output;
  assert.ok(output, "Provide --output=<new directory> outside the checkout");
  await mkdir(output);
  const evidence = join(output, "evidence");
  const site = join(output, "site");
  await mkdir(evidence);
  await stage(site, await candidate());
  const files = await inspect(site);
  const server = await host(files);
  let browser;
  try {
    await checkHost(server, files);
    browser = await chromium.launch({
      args: ["--ignore-certificate-errors-spki-list=" + server.pin],
    });
    for (const width of [390, 1440]) await visit(browser, server, files, evidence, width);
    const page = await checkCache(browser, server);
    await rollback(server, files, page);
    await page.close();
    await optional(browser, server);
    const report = {
      ...inventory(await inspect(site)),
      browser: browser.version(),
      routes,
      widths: [390, 1440],
      checks: [
        "loopback HTTPS",
        "cold entry and refresh",
        "keyboard skip",
        "axe",
        "offline illustration",
        "no prohibited requests",
        "cache reuse",
        "A-B-A restore",
        "synthetic denial and unsupported camera recovery",
      ],
    };
    await writeFile(join(evidence, "preview.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("PASS static rehearsal and synthetic camera recovery. No publication.");
  } finally {
    await browser?.close();
    await server.close();
  }
}
