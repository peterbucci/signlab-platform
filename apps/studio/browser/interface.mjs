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
      return ["#side .brand", ".brand svg", ".heading h1", "header"].map(size);
    });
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
    for (const i of [0, 1, 2, 3]) {
      assert.equal(actual[i][3], expected[i][3]);
      assert.equal(actual[i][6], expected[i][6]);
    }
    assert.ok(actual[3][2] <= 64);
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
  const header = await page.locator(".topbar").elementHandle();
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).overflowY),
    "scroll",
  );
  for (const width of [390, 841, 946, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const initial = await header.boundingBox();
    for (const [name, title] of [
      ["Compare", "Compare experiments"],
      ["Datasets", "Datasets"],
      ["Model registry", "Model registry"],
    ]) {
      const gate = Promise.withResolvers();
      await page.route("**/monitor/{experiments,datasets}", async (route) => {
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
        assert.deepEqual(await header.boundingBox(), initial);
        assert.ok(
          await header.evaluate((bar) => {
            const [picker, actions] = [...bar.children].map((el) => el.getBoundingClientRect());
            return (
              Math.abs(picker.y + picker.height / 2 - actions.y - actions.height / 2) < 1 &&
              picker.right <= actions.left &&
              bar.scrollWidth <= bar.clientWidth
            );
          }),
          "one header row at " + width,
        );
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: "wait" });
      }
      await page.getByRole("heading", { name: "Connection interrupted" }).waitFor();
      assert.equal(await page.locator(".loading-skeleton").count(), 0);
      assert.equal(await page.locator("main h1:visible").innerText(), title);
      assert.deepEqual(await header.boundingBox(), initial);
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
