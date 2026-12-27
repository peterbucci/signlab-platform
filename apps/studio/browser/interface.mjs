import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";

// Measure the approved document in a separate page. Never mount its content or
// supply invented experiments to Studio. Vite preview has no private API.
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const approved = await browser.newPage();
  const startup = await browser.newPage();
  // Use a delayed, test-only native bridge; never start or install real services.
  await startup.addInitScript(() => {
    window.signlabDesktop = {
      start: () =>
        new Promise((resolve) => {
          window.completeStartup = resolve;
        }),
      install: () => Promise.resolve({}),
      sample: () => Promise.resolve({ error: "Not available in the layout test." }),
    };
  });
  await startup.goto(app.resolvedUrls.local[0]);
  await startup.getByRole("heading", { name: "SignLab Studio", exact: true }).waitFor();
  assert.equal(
    await startup.getByRole("status").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  for (const [width, height] of [
    [390, 540],
    [1024, 768],
    [1440, 900],
  ]) {
    await startup.setViewportSize({ width, height });
    assert.equal(await startup.locator("#side").count(), 0);
    const bounds = await startup.locator(".startup-content").boundingBox();
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) < 2);
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - height / 2) < 2);
    assert.ok(await startup.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await startup.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await startup.locator(".startup-spinner").evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  await startup.evaluate(() => window.completeStartup({ error: "Test connection failure." }));
  await startup.getByRole("alert").filter({ hasText: "Test connection failure." }).waitFor();
  assert.equal(await startup.locator(".startup-spinner").count(), 0);
  await startup.getByRole("button", { name: "Retry connection" }).waitFor();
  await startup.getByRole("button", { name: "Install service images" }).click();
  await startup.getByRole("heading", { name: "Experiments", exact: true }).waitFor();
  await startup.close();
  // Hold catalog reads across rapid navigation. No previous data or fake controls.
  const slow = await browser.newPage({ reducedMotion: "reduce" });
  slow.setDefaultTimeout(6000);
  const pending = Promise.withResolvers();
  await slow.route("**/monitor/**", async (route) => {
    await pending.promise;
    await route.fulfill({ json: [] });
  });
  try {
    for (const [path, layout] of [
      ["#experiments", "experiments"],
      ["#experiments/test/model", "columns"],
      ["#experiments/test/prepare", "equal"],
      ["#jobs", "jobs"],
    ]) {
      await slow.goto(app.resolvedUrls.local[0] + path);
      const placeholder = slow.locator(".loading-skeleton");
      await placeholder.locator(".sk-layout-" + layout).waitFor();
      if (path.includes("/test/")) {
        assert.equal(
          (await placeholder.locator(".sk-current").innerText()).trim().toLowerCase(),
          path.split("/")[2],
        );
      }
      assert.equal(await placeholder.locator("a, button, input, [tabindex]").count(), 0);
      assert.equal(
        await placeholder
          .locator(".sk-bar")
          .first()
          .evaluate((el) => getComputedStyle(el).animationName),
        "none",
      );
    }
  } finally {
    pending.resolve();
    await slow.unrouteAll({ behavior: "wait" });
    await slow.close();
  }
  const writes = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.method());
  });
  page.setDefaultTimeout(8000);
  await approved.goto(
    new URL("../../../docs/design/v2/SignLab-Studio-v2.html", import.meta.url).href,
  );
  await page.goto(app.resolvedUrls.local[0]);
  await page.getByRole("heading", { name: "Connection interrupted" }).waitFor();
  async function measure(documentPage) {
    return documentPage.evaluate(() => {
      const size = (selector) => {
        const node = document.querySelector(selector);
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return [
          Math.round(rect.x),
          Math.round(rect.width),
          Math.round(rect.height),
          style.backgroundColor,
          style.borderRadius,
          style.fontSize,
          style.fontFamily,
        ];
      };
      // The global header was deliberately removed during owner review.
      return ["#side .brand", ".brand svg", ".heading h1"].map(size);
    });
  }
  async function checkNavigation(width) {
    assert.equal(await page.locator(".shell > header, .topbar").count(), 0);
    const menu = page.getByRole("button", { name: "Open menu" });
    assert.equal(await menu.isVisible(), width <= 840);
    const main = page.locator("main:visible");
    assert.equal((await main.boundingBox()).y, 0, "No global header space");
    if (width <= 840) {
      const button = await menu.boundingBox();
      const heading = await main
        .locator(".heading")
        .first()
        .evaluate((row) => {
          const bounds = row.getBoundingClientRect();
          return {
            left: bounds.left + parseFloat(getComputedStyle(row).paddingLeft),
            top: bounds.top,
            bottom: bounds.bottom,
          };
        });
      assert.ok(button.x + button.width <= heading.left, "Menu beside the heading");
      assert.ok(button.y < heading.bottom && button.y + button.height > heading.top);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 800],
    [1024, 768],
    [390, 844],
  ]) {
    await Promise.all([approved, page].map((t) => t.setViewportSize({ width, height })));
    const expected = await measure(approved);
    const actual = await measure(page);
    for (const i of [0, 1, 2]) {
      assert.equal(actual[i][3], expected[i][3]);
      assert.equal(actual[i][6], expected[i][6]);
    }
    await checkNavigation(width);
    await page.getByRole("button", { name: "New experiment", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Create sample experiment" }).count(), 0);
    assert.equal(await page.locator(".flow").count(), 0, "No unsaved workflow on home");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Jobs & lineage", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#mobile:focus").waitFor();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Camera lab", exact: true }).click();
  await page.getByRole("button", { name: "Accuracy test", exact: true }).click();
  assert.equal(
    await page.getByRole("link", { name: /Accuracy test/ }).getAttribute("href"),
    "http://127.0.0.1:4176/#/accuracy",
  );
  // Hold real requests in flight. Neither the pending state nor a failed
  // connection may briefly render the experiment home on a different route.
  const sidebar = await page.locator("#side").elementHandle();
  const menu = await page.locator("#mobile").elementHandle();
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).overflowY),
    "scroll",
  );
  for (const width of [390, 841, 946, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const initial = await menu.boundingBox();
    for (const [name, title] of [
      ["Compare", "Compare experiments"],
      ["Datasets", "Datasets"],
      ["Model registry", "Model registry"],
    ]) {
      const gate = Promise.withResolvers();
      await page.route("**/monitor/{experiments,datasets,experiment-revisions}", async (route) => {
        await gate.promise;
        await route.continue();
      });
      if (width <= 840) await page.getByRole("button", { name: "Open menu" }).click();
      await page
        .getByRole("navigation", { name: "Studio" })
        .getByRole("link", { name, exact: true })
        .click();
      try {
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
        await page
          .getByRole("status")
          .filter({ hasText: /Loading datasets|Checking registered outputs/ })
          .waitFor();
        const layout = name === "Compare" ? "list" : "catalog";
        await page.locator(".loading-skeleton [aria-hidden=true] .sk-layout-" + layout).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(
          await page.getByRole("heading", { name: "Experiments", exact: true }).count(),
          0,
        );
        assert.deepEqual(await menu.boundingBox(), initial);
        await checkNavigation(width);
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: "wait" });
      }
      await page.getByRole("heading", { name: "Connection interrupted" }).waitFor();
      assert.equal(await page.locator(".loading-skeleton").count(), 0);
      assert.equal(await page.locator("main h1:visible").innerText(), title);
      assert.deepEqual(await menu.boundingBox(), initial);
      await checkNavigation(width);
      assert.ok(await sidebar.evaluate((el) => el.isConnected));
    }
  }
  await page.route("**/monitor/{experiments,datasets,experiment-revisions}", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.getByRole("link", { name: "Compare", exact: true }).click();
  await page.getByRole("heading", { name: "Choose experiments" }).waitFor();
  assert.equal(await page.locator(".loading-skeleton").count(), 0);
  assert.equal(await page.locator("main a[href='#grid'], main a[href='#compare']").count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Camera lab", exact: true }).click();
  await page.getByRole("button", { name: "Accuracy test", exact: true }).waitFor();
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  assert.deepEqual(writes, []);
  console.log(
    "Approved Studio shell, keyboard, camera boundary and read-only offline navigation passed.",
  );
} finally {
  await browser.close();
  await app.close();
}
