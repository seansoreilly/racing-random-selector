const { test, expect } = require("@playwright/test");

const phase = (page) => page.evaluate(() => window.__race.state.phase);
const removeButton = (page) => page.getByRole("button", { name: /remove winner/i });

// Draw index 0 every time, so the first name always wins.
const firstNameWins = (page) =>
  page.addInitScript(() => {
    window.crypto.getRandomValues = (buffer) => buffer.fill(0);
  });

const race = async (page, names) => {
  await page.goto("/");
  await page.locator("#nameInput").fill(names);
  await page.locator("#speedControl").fill("100");
  await page.getByRole("button", { name: /start race/i }).click();
  await expect.poll(() => phase(page), { timeout: 40_000 }).toBe("finished");
};

test.describe("Remove winner and race again", () => {
  test("removes one entry only, so a duplicate name stays, and races again", async ({ page }) => {
    await firstNameWins(page);
    await race(page, "Alex\nBo\nAlex");
    await expect(page.locator(".race-confetti").first()).toBeAttached();
    await removeButton(page).click();

    await expect(page.locator("#nameInput")).toHaveValue("Bo\nAlex");
    await expect.poll(() => phase(page)).toBe("countdown");
    await expect(page.locator(".racer")).toHaveCount(2);
    await expect(page.locator(".race-confetti")).toHaveCount(0);
  });

  test("stops cleanly when one name is left", async ({ page }) => {
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      dialog.dismiss();
    });
    await firstNameWins(page);
    await race(page, "Alex\nBo");
    await removeButton(page).click();

    await expect(page.locator("#nameInput")).toHaveValue("Bo");
    await expect(page.locator("#removeStatus")).toContainText("Add at least 2 names");
    await expect(removeButton(page)).toBeDisabled();
    expect(await phase(page)).toBe("finished");
    expect(dialogs).toEqual([]);
  });
});
