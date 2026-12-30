const { test, expect } = require("@playwright/test");

const entrants = (n) => Array.from({ length: n }, (_, i) => `Entrant ${i + 1}`);
const start = (page) => page.getByRole("button", { name: /start race/i }).click();

test("every entry has the same chance to win, and to fill the field", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate((names) => {
    const wins = names.map(() => 0);
    const raced = names.map(() => 0);
    const problems = [];
    for (let run = 0; run < 30_000; run++) {
      const { field, winnerLane } = window.__race.drawField(names);
      const entries = field.map((racer) => racer.entry);
      if (field.length !== 20 || new Set(entries).size !== 20) problems.push("field");
      if (entries.some((e, i) => i && e <= entries[i - 1])) problems.push("order");
      if (field.some((racer) => racer.name !== names[racer.entry])) problems.push("name");
      wins[field[winnerLane].entry]++;
      entries.forEach((e) => raced[e]++);
    }
    return { wins, raced, problems };
  }, entrants(30));

  expect(result.problems).toEqual([]);
  // 1,000 wins and 20,000 starts expected each; both bounds are over 6 sigma.
  for (const count of result.wins) expect(Math.abs(count - 1_000)).toBeLessThan(200);
  for (const count of result.raced) expect(Math.abs(count - 20_000)).toBeLessThan(500);
});

test("entry 25 of 30 can win, and the result says what it was drawn from", async ({ page }) => {
  await page.addInitScript(() => {
    window.crypto.getRandomValues = (buffer) => buffer.fill(24);
    window.__copied = [];
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => window.__copied.push(text) },
    });
  });
  await page.goto("/");
  await page.locator("#nameInput").fill(entrants(30).join("\n"));
  await page.locator("#speedControl").fill("100");
  await start(page);

  await expect(page.locator(".winner-name")).toContainText("Entrant 25", { timeout: 15_000 });
  await expect(page.locator(".racer")).toHaveCount(20);
  await expect(page.locator(".result-header")).toContainText("Drawn from 30 entries");
  await expect(page.locator(".result-time")).toContainText("Drawn from 30 entries");

  await page.getByRole("button", { name: /share result/i }).click();
  const order = page.getByRole("button", { name: "Copy finishing order" });
  await expect(order).toBeEnabled({ timeout: 15_000 });
  await order.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(2);
  const [shared, places] = await page.evaluate(() => window.__copied);
  expect(shared).toContain("Entrant 25 won the race! Drawn from 30 entries.");
  expect(shared).toContain("&of=30");
  expect(places).toContain("Drawn from 30 entries; 20 raced.\n1. Entrant 25\n");

  // Remove winner takes out the entry that won, not whoever had its lane.
  await page.getByRole("button", { name: /remove winner/i }).click();
  await expect(page.locator("#nameInput")).toHaveValue(entrants(30).filter((n) => n !== "Entrant 25").join("\n"));
});
