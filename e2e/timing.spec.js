const { test, expect } = require("@playwright/test");

const VIEWPORTS = { desktop: { width: 1366, height: 768 }, phone: { width: 390, height: 664 } };
const state = (page, key) => page.evaluate((k) => window.__race.state[k], key);
const start = (page) => page.getByRole("button", { name: /start race/i }).click();

// The page's clock is driven by hand, so a busy test runner cannot skew it.
for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  test(`${device}: a default race announces its winner 6 to 8 seconds after Start`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.clock.install({ time: 0 });
    await page.goto("/");
    await page.clock.pauseAt(60_000);
    await start(page);
    await page.clock.runFor(6_000);
    await expect(page.locator(".winner-name")).toHaveCount(0);
    await page.clock.runFor(2_000);
    await expect(page.locator(".winner-name")).toBeVisible();
  });
}

test.describe("While stragglers are still running", () => {
  // Draw the first name, then slow everyone else right down.
  const raceWithStragglers = async (page) => {
    await page.addInitScript(() => {
      window.crypto.getRandomValues = (buffer) => buffer.fill(0);
    });
    await page.goto("/");
    await page.locator("#nameInput").fill("Alex\nBo\nCy");
    await page.locator("#speedControl").fill("100");
    await start(page);
    await page.evaluate(() => {
      window.__race.state.participants.slice(1).forEach((p) => (p.baseSpeed = 0.05));
    });
    await expect(page.locator(".winner-name")).toContainText("Alex", { timeout: 15_000 });
    expect(await state(page, "allFinished")).toBe(false);
  };

  test("the winner is already in history, and New race stops the rest", async ({ page }) => {
    await raceWithStragglers(page);
    await expect(page.locator(".result-winner")).toContainText("Alex");
    await page.getByRole("button", { name: /new race/i }).click();
    expect(await state(page, "raceInterval")).toBeNull();
    await page.waitForTimeout(500);
    expect(await state(page, "phase")).toBe("idle");
    expect(await page.evaluate(() => window.__race.state.participants.map((p) => p.x))).toEqual([20, 20, 20]);
  });

  test("Remove winner starts a clean race", async ({ page }) => {
    await raceWithStragglers(page);
    await page.getByRole("button", { name: /remove winner/i }).click();
    await expect.poll(() => state(page, "phase")).toBe("countdown");
    await expect(page.locator(".racer")).toHaveCount(2);
    await expect(page.locator(".result-winner")).toHaveCount(1);
  });

  test("the last-home line is filled in when everyone is back", async ({ page }) => {
    await raceWithStragglers(page);
    await page.evaluate(() => window.__race.state.participants.slice(1).forEach((p) => (p.baseSpeed = 1)));
    await expect(page.locator(".last-place")).toContainText("Last home:", { timeout: 15_000 });
    await expect(page.locator(".result-winner")).toHaveCount(1);
  });
});
