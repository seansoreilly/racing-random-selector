const { test, expect } = require("@playwright/test");

test("race_started is sent at Start with counts only, never names", async ({ page }) => {
  const logs = [];
  page.on("console", async (msg) => {
    if (msg.text().startsWith("[Analytics Event]: race_started")) {
      logs.push(await msg.args()[1].jsonValue());
    }
  });
  await page.goto("/");
  await page.locator("#nameInput").fill("Secretname\nOtherperson");
  await page.getByRole("button", { name: /start race/i }).click();

  await expect.poll(() => logs.length).toBe(1);
  expect(logs[0]).toEqual({ entry_count: 2, participant_count: 2, speed: "fast", names_source: "typed" });
});
