const { test, expect } = require("@playwright/test");

const entrants = (n) => Array.from({ length: n }, (_, i) => `Entrant ${i + 1}`).join("\n");

test("says by the box how many of a long list will race, without a pop-up", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.dismiss();
  });
  await page.goto("/");
  const notice = page.locator("#limitNotice");
  await page.locator("#nameInput").fill(entrants(30));
  await expect(notice).toHaveText("30 names: the winner is drawn from all of them, and 20 race");
  await page.getByRole("button", { name: /start race/i }).click();
  await expect(page.locator(".racer")).toHaveCount(20);
  expect(dialogs).toEqual([]);
});

test("the notice goes when the list fits", async ({ page }) => {
  await page.goto("/");
  await page.locator("#nameInput").fill(entrants(21));
  await expect(page.locator("#limitNotice")).toContainText("21 names");
  await page.locator("#nameInput").fill(entrants(20));
  await expect(page.locator("#limitNotice")).toHaveText("");
});
