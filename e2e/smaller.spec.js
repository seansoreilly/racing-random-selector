const { test, expect } = require("@playwright/test");

const start = (page) => page.getByRole("button", { name: /start race/i });
const nameBox = (page) => page.locator("#nameInput");

test("too few names is said inline, not in a pop-up, and clears on typing", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.dismiss();
  });
  await page.goto("/");
  await nameBox(page).fill("Alex");
  await start(page).click();
  const error = page.getByRole("alert");
  await expect(error).toHaveText("Please enter at least 2 names to start the race.");
  await nameBox(page).fill("Alex\nBo");
  await expect(error).toHaveText("");
  expect(dialogs).toEqual([]);
});

test("a single line can be separated by commas", async ({ page }) => {
  await page.goto("/");
  await nameBox(page).fill("Ann, Bob, Cat,, Dan,");
  await start(page).click();
  await expect(page.locator(".racer-name")).toHaveText(["Ann", "Bob", "Cat", "Dan"]);
});

test("commas stay part of the names on a list of several lines", async ({ page }) => {
  await page.goto("/");
  await nameBox(page).fill("Smith, John\nNguyen, An");
  await expect(page.locator(".racer-name")).toHaveText(["Smith, John", "Nguyen, An"]);
});

test("confetti stays with the screen when the page is scrolled", async ({ page }) => {
  await page.goto("/");
  await page.locator("#speedControl").fill("100");
  await start(page).click();
  const confetti = page.locator(".race-confetti").first();
  await expect(confetti).toBeAttached({ timeout: 15_000 });
  expect(await confetti.evaluate((el) => getComputedStyle(el).position)).toBe("fixed");
});

test("focus stays on Start through a race, and a second press does nothing", async ({ page }) => {
  await page.goto("/");
  await nameBox(page).fill("Alex\nBo");
  await page.locator("#speedControl").fill("100");
  await start(page).focus();
  await page.keyboard.press("Enter");
  await expect(start(page)).toBeFocused();
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await expect(page.locator(".winner-name")).toBeVisible({ timeout: 6_000 });
  await expect(start(page)).toBeFocused();
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
});

test("long names are one line with an ellipsis on a phone landing page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/car-race-name-picker");
  await nameBox(page).fill("Christopher Montgomery-Smythe\nBo");
  const label = page.locator(".racer-name").first();
  await expect(label).toHaveCSS("text-overflow", "ellipsis");
  await expect(label).toHaveCSS("white-space", "nowrap");
  const chip = await page.locator(".racer-chip").first().boundingBox();
  const lane = await page.locator(".race-lane").first().boundingBox();
  expect(chip.height).toBeLessThanOrEqual(lane.height);
});

test("unknown pages get a styled 404 with a way home", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the race" }).click();
  await expect(page.locator("#nameInput")).toBeVisible();
});

test("/favicon.ico is served", async ({ request }) => {
  const response = await request.get("/favicon.ico");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/");
});
