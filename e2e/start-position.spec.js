const { test, expect } = require("@playwright/test");

const PATHS = ["/", "/car-race-name-picker", "/random-race-generator", "/horse-race-name-picker"];

for (const path of PATHS) {
  test(`${path}: Start sits directly under the names box, with speed below it`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(path);
    const box = (selector) => page.locator(selector).boundingBox();
    const names = await box("#nameInput");
    const start = await box("#startRace");
    const speed = await box("#speedControl");
    const gap = start.y - (names.y + names.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(24);
    expect(speed.y).toBeGreaterThan(start.y + start.height);
    // On the first screen of a phone.
    expect(start.y + start.height).toBeLessThan(664);
  });
}
