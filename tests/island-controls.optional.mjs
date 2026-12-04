import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { playwright } from "../tools/qa/dependencies.mjs";
import { nestedServer } from "../tools/qa/browser.mjs";

test(
  "island reminder stays until acknowledged; mouse controls and touch instructions work",
  { timeout: 180000 },
  async () => {
    const served = nestedServer(path.resolve("dist/island")),
      base = await served.start();
    const browser = await playwright().chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({
          viewport: { width: 900, height: 700 },
        }),
        errors = [];
      page.setDefaultTimeout(30000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base);
      await page
        .locator("#garden[data-ready=true]")
        .waitFor({ timeout: 30000 });
      console.log("Desktop island ready");
      const intro = page.locator("#controls-intro");
      await intro.waitFor();
      assert.equal(await page.locator(".desktop-controls").isVisible(), true);
      const introFrames = await page.evaluate(
        () => window.habitatPreview.read().frames,
      );
      await page.waitForTimeout(3000);
      assert.equal(await intro.isVisible(), true);
      assert.equal(
        await page.evaluate(() => window.habitatPreview.read().frames),
        introFrames,
      );
      await page.keyboard.press("Escape");
      assert.equal(await intro.isVisible(), true);
      const camera = () =>
        page.evaluate(() => window.habitatPreview.read().camera);
      const locked = await camera();
      await page.keyboard.press("e");
      assert.equal((await camera()).yaw, locked.yaw);
      await page.locator("#controls-start").click();
      await intro.waitFor({ state: "hidden" });
      console.log("Reminder acknowledged");
      await page.mouse.move(600, 360);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(730, 400, { steps: 8 });
      await page.mouse.up({ button: "right" });
      const turned = await camera();
      assert.ok(Math.abs(turned.yaw - locked.yaw) > 20);
      await page.mouse.wheel(0, -350);
      await page.waitForTimeout(150);
      const zoomed = await camera();
      assert.ok(zoomed.zoom > turned.zoom);
      await page.mouse.move(600, 360);
      await page.mouse.down();
      await page.mouse.move(690, 420, { steps: 8 });
      await page.mouse.up();
      const panned = await camera();
      assert.ok(
        Math.hypot(...panned.target.map((n, i) => n - zoomed.target[i])) > 0.2,
      );
      await page.keyboard.press("q");
      assert.ok(Math.abs((await camera()).yaw - panned.yaw) > 10);
      await page.locator("#build-toggle").click();
      await page.locator('[data-tool="water"]').click();
      const before = await page.evaluate(() => window.habitatPreview.read());
      await page.mouse.move(600, 360);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(700, 360, { steps: 8 });
      await page.mouse.up({ button: "right" });
      const after = await page.evaluate(() => window.habitatPreview.read());
      assert.notEqual(after.camera.yaw, before.camera.yaw);
      assert.deepEqual(after.areas, before.areas);
      assert.equal(after.history, before.history);
      assert.deepEqual(errors, []);
      await page.close();
      console.log("Mouse pan, wheel, right drag and Q/E verified");
      const mobile = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      mobile.setDefaultTimeout(30000);
      await mobile.goto(base);
      await mobile
        .locator("#garden[data-ready=true]")
        .waitFor({ timeout: 30000 });
      assert.equal(await mobile.locator(".touch-controls").isVisible(), true);
      assert.equal(
        await mobile.locator(".desktop-controls").isVisible(),
        false,
      );
      const bounds = await mobile.locator("#controls-intro").boundingBox();
      assert.ok(
        bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= 391 &&
          bounds.y + bounds.height <= 845,
      );
      await mobile.locator("#controls-start").tap();
      assert.equal(await mobile.locator("#controls-intro").isVisible(), false);
      await mobile.reload();
      await mobile
        .locator("#garden[data-ready=true]")
        .waitFor({ timeout: 30000 });
      assert.equal(await mobile.locator("#controls-intro").isVisible(), true);
      await mobile.close();
      console.log("Touch instructions and re-entry verified");
    } finally {
      await browser.close();
      served.server.closeAllConnections();
      await served.close();
    }
  },
);
