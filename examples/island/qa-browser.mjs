import assert from "node:assert/strict";
export async function ready(page) {
  await page.locator('#garden[data-ready="true"]').waitFor({ timeout: 30000 });
  await page.locator("#controls-start").click();
}
export async function profile(page) {
  await page.waitForTimeout(1000);
}
export async function snapshot(page) {
  return page.evaluate(() => ({
    animals: document.querySelector("#animal-count").textContent,
    species: document.querySelector("#species-count").textContent,
    paused: document.querySelector("#pause").getAttribute("aria-pressed"),
  }));
}
export const scenarios = [
  {
    name: "动物手记",
    async run({ page, checkpoint }) {
      await page.locator("#collection-toggle").click();
      await checkpoint("动物手记");
      await page.locator("#collection-close").click();
    },
  },
  {
    name: "天气与暂停",
    async run({ page, checkpoint }) {
      await page.locator("#scene-toggle").click();
      await page.locator('[data-weather="rain"]').click();
      await page.locator("#pause").click();
      assert.equal(
        await page.locator("#pause").getAttribute("aria-pressed"),
        "true",
      );
      await checkpoint("微雨与暂停");
      await page.locator("#pause").click();
      assert.equal(
        await page.locator("#pause").getAttribute("aria-pressed"),
        "false",
      );
      await page.locator("#scene-close").click();
    },
  },
];
