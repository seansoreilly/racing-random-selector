const { test, expect } = require("@playwright/test");

const panel = (page) => page.locator("#sharedResult");

test("a shared result link shows the claim, labelled as unverified", async ({ page }) => {
  await page.goto(`/#won=${encodeURIComponent("Zoë & Bo")}&of=240`);
  await expect(panel(page)).toContainText("A shared link says Zoë & Bo won, drawn from 240 entries.");
  await expect(panel(page)).toContainText("not verified");
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.locator("#winner")).toBeHidden();
});

test("markup in a shared result is shown as text, and Start clears it", async ({ page }) => {
  const hostile = "<img src=x onerror=window.__pwned=1>";
  await page.goto(`/#won=${encodeURIComponent(hostile)}&of=2`);
  await expect(panel(page)).toContainText(hostile);
  await expect(panel(page).locator("img")).toHaveCount(0);
  await page.getByRole("button", { name: /start race/i }).click();
  await expect(panel(page)).toBeHidden();
});

test("a malformed result link shows nothing", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const hash of ["#won=%E0%A4%A&of=3", "#won=Alex", "#won=Alex&of=0", "#won=Alex&of=abc", "#won=&of=3"]) {
    await page.goto("about:blank");
    await page.goto(`/${hash}`);
    await expect(page.locator("#nameInput")).toBeVisible();
    await expect(panel(page)).toBeHidden();
  }
  expect(errors).toEqual([]);
});
