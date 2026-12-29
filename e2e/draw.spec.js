const { test, expect } = require("@playwright/test");

test.describe("Fair draw", () => {
  test("the winner comes from crypto.getRandomValues, not Math.random", async ({ page }) => {
    await page.addInitScript(() => {
      Math.random = () => 0;
      window.crypto.getRandomValues = (buffer) => buffer.fill(3);
    });
    await page.goto("/");
    await page.getByRole("button", { name: /load demo/i }).click();
    expect(await page.evaluate(() => window.__race.state.selectedWinner)).toBe(3);
  });

  test("draws stay in bounds and cover every entry evenly", async ({ page }) => {
    await page.goto("/");
    const result = await page.evaluate(() => {
      const { randomInt } = window.__race;
      const outOfBounds = [];
      for (let n = 1; n <= 20; n++) {
        for (let i = 0; i < 500; i++) {
          const value = randomInt(n);
          if (!Number.isInteger(value) || value < 0 || value >= n) outOfBounds.push([n, value]);
        }
      }
      const counts = [0, 0, 0];
      for (let i = 0; i < 30000; i++) counts[randomInt(3)]++;
      return { outOfBounds, counts };
    });
    expect(result.outOfBounds).toEqual([]);
    // Expected 10000 each; 600 is over seven standard deviations.
    for (const count of result.counts) expect(Math.abs(count - 10000)).toBeLessThan(600);
  });

  test("values that would bias the result are redrawn, and drawing always ends", async ({ page }) => {
    await page.goto("/");
    const result = await page.evaluate(() => {
      const { randomInt } = window.__race;
      // For n = 3 only 0xFFFFFFFF is past the last full multiple.
      const draw = (values) => {
        let calls = 0;
        const value = randomInt(3, (buffer) => {
          buffer[0] = values[Math.min(calls++, values.length - 1)];
        });
        return { value, calls };
      };
      return {
        redrawn: draw([0xffffffff, 4]),
        lastAccepted: draw([0xfffffffe]),
        stuck: draw([0xffffffff]),
      };
    });
    expect(result.redrawn).toEqual({ value: 1, calls: 2 });
    expect(result.lastAccepted).toEqual({ value: 2, calls: 1 });
    expect(result.stuck).toEqual({ value: 0, calls: 100 });
  });
});
