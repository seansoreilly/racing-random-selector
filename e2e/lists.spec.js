const { test, expect } = require("@playwright/test");

const save = async (page, listName, names) => {
  await page.locator("#nameInput").fill(names);
  await page.locator("#listName").fill(listName);
  await page.getByRole("button", { name: "Save list", exact: true }).click();
};
const status = (page) => page.locator("#listStatus");
const items = (page) => page.locator("#savedLists li");

test.describe("Saved lists", () => {
  test("saves, survives a reload, loads and deletes", async ({ page }) => {
    await page.goto("/");
    await save(page, "Team", "Alex\n\n Bo ");
    await page.locator("#nameInput").fill("Cy\nDee");
    await page.reload();

    await page.getByRole("button", { name: "Load list Team" }).click();
    await expect(page.locator("#nameInput")).toHaveValue("Alex\nBo");
    await expect(page.locator(".racer")).toHaveCount(2);

    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete list Team" }).click();
    await expect(items(page)).toHaveCount(0);
    await page.reload();
    await expect(items(page)).toHaveCount(0);
  });

  test("keeps ten lists at most, and saving an existing name updates it", async ({ page }) => {
    await page.goto("/");
    for (let i = 1; i <= 10; i++) await save(page, `List ${i}`, "Alex\nBo");
    await save(page, "One too many", "Alex\nBo");
    await expect(status(page)).toContainText("up to 10 lists");
    await expect(items(page)).toHaveCount(10);

    await save(page, "List 3", "Cy\nDee");
    await expect(status(page)).toHaveText('Updated "List 3".');
    await page.getByRole("button", { name: "Load list List 3", exact: true }).click();
    await expect(page.locator("#nameInput")).toHaveValue("Cy\nDee");
  });

  test("says so when storage is full", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await page.goto("/");
    await save(page, "Team", "Alex\nBo");
    await expect(status(page)).toContainText("Could not save");
    await expect(items(page)).toHaveCount(0);
    await expect(page.locator("#listName")).toHaveValue("Team");
  });

  test("blocked storage does not break the page", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await save(page, "Team", "Alex\nBo");
    await expect(status(page)).toContainText("Could not save");
    expect(errors).toEqual([]);
  });

  test("damaged or hostile stored data is shown as text or ignored", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("raceLists", JSON.stringify({
        lists: [null, { name: 5, names: "x" }, { name: "<img src=x onerror=1>", names: "Alex\nBo" }],
      }));
    });
    await page.goto("/");
    await expect(items(page)).toHaveCount(1);
    await expect(items(page).locator("span")).toHaveText("<img src=x onerror=1>");
    await expect(page.locator("#savedLists img")).toHaveCount(0);
  });
});
