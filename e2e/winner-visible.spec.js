const { test, expect } = require("@playwright/test");

const NAMES = "Al\nBo\nChristopher Montgomery-Smythe\nPriya\nMaximiliana Featherstonehaugh\nJo";
const VIEWPORTS = { desktop: { width: 1366, height: 768 }, phone: { width: 390, height: 664 } };

for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  test.describe(`${device}: the visible winner is the announced winner`, () => {
    test.use({ viewport });

    test("has the greatest front edge at the first finish, over 1,000 races", async ({ page }) => {
      await page.goto("/");
      await page.locator("#nameInput").fill(NAMES);
      await expect(page.locator(".racer")).toHaveCount(6);

      const failures = await page.evaluate(() => {
        const { state, advanceRace } = window.__race;
        const chips = [...document.querySelectorAll(".racer-chip")];
        const offsets = chips.map((chip) => chip.getBoundingClientRect().width);
        let bad = 0;
        for (let run = 0; run < 1000; run++) {
          const winner = run % chips.length;
          const race = {
            finishLine: state.finishLine,
            speedSetting: 70,
            finishOrder: [],
            participants: chips.map((_, i) => ({
              x: 20, baseSpeed: 1 + Math.random() * 0.5, finished: false, winning: i === winner, laneIndex: i,
            })),
          };
          for (let tick = 0; tick < 5000 && race.finishOrder.length === 0; tick++) advanceRace(race, Math.random);
          const fronts = race.participants.map((p, i) => p.x + offsets[i]);
          if (race.finishOrder[0] !== winner || fronts.some((front, i) => i !== winner && front >= fronts[winner] - 8)) bad++;
        }
        return bad;
      });
      expect(failures).toBe(0);
    });

    test("is furthest forward on screen when announced, and afterwards", async ({ page }) => {
      await page.goto("/");
      await page.locator("#nameInput").fill(NAMES);
      await page.locator("#speedControl").fill("100");
      await page.evaluate(() => {
        const snapshot = () => ({
          drawn: window.__race.state.selectedWinner,
          rights: [...document.querySelectorAll(".racer-chip")].map((c) => c.getBoundingClientRect().right),
          banner: document.querySelector(".winner-name").textContent,
          name: window.__race.state.participants[window.__race.state.selectedWinner].name,
        });
        new MutationObserver((_, observer) => {
          if (!document.querySelector(".winner-name")) return;
          observer.disconnect();
          window.__atAnnounce = snapshot();
        }).observe(document.getElementById("winner"), { childList: true, subtree: true });
      });
      await page.getByRole("button", { name: /start race/i }).click();
      await page.waitForFunction(() => window.__atAnnounce, null, { timeout: 60_000 });

      const assertWinnerAhead = ({ rights, drawn }) =>
        rights.forEach((right, i) => {
          if (i !== drawn) expect(rights[drawn]).toBeGreaterThan(right + 4);
        });
      const atAnnounce = await page.evaluate(() => window.__atAnnounce);
      expect(atAnnounce.banner).toContain(atAnnounce.name);
      assertWinnerAhead(atAnnounce);

      await page.waitForFunction(() => window.__race.state.allFinished, null, { timeout: 60_000 });
      await page.waitForTimeout(300);
      const rights = await page.locator(".racer-chip").evaluateAll((chips) => chips.map((c) => c.getBoundingClientRect().right));
      assertWinnerAhead({ rights, drawn: atAnnounce.drawn });
    });
  });
}
