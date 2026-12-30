const { test, expect } = require("@playwright/test");

test("Copy finishing order waits for the last racer and lists everyone in order", async ({ page }) => {
  await page.addInitScript(() => {
    window.crypto.getRandomValues = (buffer) => buffer.fill(0);
    window.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => window.__copied.push(text) },
    });
  });
  await page.goto("/");
  await page.locator("#nameInput").fill("Alex\nBo\nCy");
  await page.locator("#speedControl").fill("100");
  await page.getByRole("button", { name: /start race/i }).click();
  // Make Cy slow and Bo slower, so the order is known and they lag the winner.
  await page.evaluate(() => {
    const [, bo, cy] = window.__race.state.participants;
    bo.baseSpeed = 0.05;
    cy.baseSpeed = 0.4;
  });

  const button = page.getByRole("button", { name: "Copy finishing order" });
  await expect(page.locator(".winner-name")).toContainText("Alex", { timeout: 15_000 });
  await expect(button).toBeDisabled();
  await page.evaluate(() => (window.__race.state.participants[2].baseSpeed = 1.5));
  await page.waitForTimeout(1_500);
  await page.evaluate(() => (window.__race.state.participants[1].baseSpeed = 1));

  await expect(button).toBeEnabled({ timeout: 15_000 });
  await button.click();
  await expect(page.locator("#orderStatus")).toHaveText("Finishing order copied.");
  expect(await page.evaluate(() => window.__copied)).toEqual(["1. Alex\n2. Cy\n3. Bo"]);
});
