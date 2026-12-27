const { test, expect } = require("@playwright/test");

// Full-race lifecycle smoke test against the real app, driven through the UI,
// using the window.__race test hook (state/PHASE) for assertions that would
// otherwise require flaky pixel/text scraping.

test.describe("Race lifecycle", () => {
  test("racers move, race completes, and the announced winner matches state.selectedWinner", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: /load demo/i }).click();
    await expect(page.locator("#nameInput")).not.toHaveValue("");

    const firstRacer = page.locator("#racer-0");
    await expect(firstRacer).toBeVisible(); // racers preview at the start line as soon as names exist

    await page.getByRole("button", { name: /start race/i }).click();

    // Countdown (3-2-1-GO) runs for ~4s before racing begins.
    await expect
      .poll(async () => page.evaluate(() => window.__race?.state?.phase), { timeout: 8_000 })
      .toBe("running");

    const racer = page.locator("#racer-0");
    await expect(racer).toBeVisible();

    const transformBefore = await racer.evaluate((el) => el.style.transform);

    await expect
      .poll(async () => {
        const transformNow = await racer.evaluate((el) => el.style.transform);
        return transformNow !== transformBefore;
      }, { timeout: 5_000 })
      .toBe(true);

    // Race should complete on its own.
    await expect
      .poll(async () => page.evaluate(() => window.__race?.state?.phase), { timeout: 30_000 })
      .toBe("finished");

    const raceInfo = await page.evaluate(() => {
      const { state } = window.__race;
      const winnerIndex = state.finishOrder[0];
      return {
        selectedWinnerName: state.participants[state.selectedWinner].name,
        actualWinnerName: state.participants[winnerIndex].name,
      };
    });

    // The pre-selected winner should be the one who actually finished first.
    expect(raceInfo.actualWinnerName).toBe(raceInfo.selectedWinnerName);

    const winnerDisplay = page.locator("#winner .winner-name");
    await expect(winnerDisplay).toContainText(raceInfo.selectedWinnerName);
  });

  test("new race during countdown returns to idle and no race starts afterwards", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: /load demo/i }).click();
    await page.getByRole("button", { name: /start race/i }).click();

    await expect
      .poll(async () => page.evaluate(() => window.__race?.state?.phase), { timeout: 4_000 })
      .toBe("countdown");

    await page.getByRole("button", { name: /new race/i }).click();

    await expect
      .poll(async () => page.evaluate(() => window.__race?.state?.phase))
      .toBe("idle");

    // Give the race enough time to have started/finished if the reset had failed to stick.
    await page.waitForTimeout(6_000);

    expect(await page.evaluate(() => window.__race?.state?.phase)).toBe("idle");
    expect(await page.evaluate(() => window.__race?.state?.raceInterval)).toBeNull();
  });
});

test.describe("Analytics", () => {
  test("off production hostnames events are logged, never sent to GA", async ({ page }) => {
    const logs = [];
    page.on("console", (msg) => logs.push(msg.text()));

    await page.goto("/");

    const gaState = await page.evaluate(() => ({
      dataLayer: (window.dataLayer || []).map((entry) => entry[0]),
    }));
    // No 'js' / 'config' commands are queued on localhost.
    expect(gaState.dataLayer).not.toContain("config");

    await page.getByRole("button", { name: /load demo/i }).click();
    await expect.poll(() => logs.some((l) => l.includes("[Analytics Event]: load_demo_names"))).toBe(true);

    const afterEvent = await page.evaluate(() => (window.dataLayer || []).map((entry) => entry[0]));
    expect(afterEvent).not.toContain("event");
  });

  test("selection_generated is emitted when a race finishes", async ({ page }) => {
    const logs = [];
    page.on("console", (msg) => logs.push(msg.text()));

    await page.goto("/");
    await page.getByRole("button", { name: /load demo/i }).click();
    await page.getByRole("button", { name: /start race/i }).click();

    await expect
      .poll(async () => page.evaluate(() => window.__race?.state?.phase), { timeout: 40_000 })
      .toBe("finished");

    expect(logs.some((l) => l.includes("[Analytics Event]: selection_generated"))).toBe(true);
  });
});

test.describe("History rendering safety", () => {
  test("malicious colour and quote characters from localStorage cannot break out of style or add attributes", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("raceResults", JSON.stringify({
        version: 1,
        entries: [
          { participant: 'Eve" onmouseover="window.__pwned=1', color: 'red" onmouseover="window.__pwned=1" data-x="', character: "🏃", timestamp: "now" },
          { participant: "Ok", color: "#22c55e", character: "🏃", timestamp: "now" },
        ],
      }));
    });
    await page.goto("/");

    const swatches = page.locator(".result-color");
    await expect(swatches).toHaveCount(2);

    // Newest first: the valid colour is kept, the malicious one falls back.
    await expect(swatches.nth(0)).toHaveAttribute("style", /background-color:\s*(#22c55e|rgb\(34, 197, 94\))/);
    const evil = swatches.nth(1);
    expect(await evil.evaluate((el) => el.getAttributeNames().sort())).toEqual(["class", "style"]);
    await expect(evil).toHaveAttribute("style", /background-color:\s*(#3b82f6|rgb\(59, 130, 246\))/i);

    const winner = page.locator(".result-winner").nth(1);
    expect(await winner.evaluate((el) => el.getAttributeNames())).toEqual(["class"]);
    await expect(winner).toContainText('Eve" onmouseover="window.__pwned=1');
  });
});
