const { test, expect } = require("@playwright/test");

const VIEWPORTS = { desktop: { width: 1366, height: 768 }, phone: { width: 390, height: 664 } };
const start = (page) => page.getByRole("button", { name: /start race/i }).click();
const fully = (locator) => expect(locator).toBeInViewport({ ratio: 0.99 });

for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  test(`${device}: one tap on an empty box shows the countdown, then the whole result`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // Top lane wins: the first to be scrolled off if the result is too tall.
    await page.addInitScript(() => {
      window.crypto.getRandomValues = (buffer) => buffer.fill(0);
    });
    await page.goto("/");
    await start(page);
    await fully(page.locator(".countdown-display"));
    await expect(page.locator(".winner-name")).toBeVisible({ timeout: 20_000 });
    await fully(page.locator(".winner-name"));
    await fully(page.getByRole("button", { name: /share result/i }));
    await fully(page.getByRole("button", { name: /remove winner/i }));
    await fully(page.locator(".racer.winner .racer-chip"));
  });
}

test("desktop: a 20 lane track fits on screen", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop);
  await page.goto("/");
  await page.locator("#nameInput").fill(Array.from({ length: 20 }, (_, i) => `Student ${i + 1}`).join("\n"));
  await start(page);
  await fully(page.locator("#raceTrackContainer"));
  const lanes = await page.locator(".race-lane").evaluateAll((all) =>
    all.map((lane) => ({
      lane: lane.getBoundingClientRect().height,
      chip: lane.querySelector(".racer-chip").getBoundingClientRect().height,
    }))
  );
  for (const { lane, chip } of lanes) {
    expect(chip).toBeLessThanOrEqual(lane);
    expect(lane).toBeGreaterThanOrEqual(32);
  }
});

test("reduced motion: racers do not glide, and there is no dust or confetti", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await start(page);
  await expect.poll(() => page.evaluate(() => window.__race.state.phase)).toBe("running");
  await page.waitForTimeout(1_500);
  const transforms = await page.locator(".racer").evaluateAll((all) => all.map((r) => r.style.transform));
  for (const transform of transforms) expect(transform).toContain("translateX(20px)");
  await expect(page.locator(".running-dust")).toHaveCount(0);
  await expect(page.locator(".winner-name")).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_500);
  await expect(page.locator(".race-confetti")).toHaveCount(0);
});
