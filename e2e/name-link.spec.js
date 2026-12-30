const { test, expect } = require("@playwright/test");

const PRODUCTION = "https://www.racingrandomselector.top";
const HOSTILE = "<img src=x onerror=window.__pwned=1>";
const fragment = (names) => `#names=${encodeURIComponent(names.join("\n"))}`;
const nameBox = (page) => page.locator("#nameInput");
const linkStatus = (page) => page.locator("#linkStatus");
const copyButton = (page) => page.getByRole("button", { name: /copy link with these names/i });

const stubClipboard = (page) =>
  page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => window.__copied.push(text) },
    });
  });
const copied = (page) => page.evaluate(() => window.__copied);

test.describe("Copy link with these names", () => {
  test("copies a capped link that loads the same names and then clears the address bar", async ({ page }) => {
    await stubClipboard(page);
    await page.goto("/car-race-name-picker");
    await copyButton(page).click();
    await expect(linkStatus(page)).toHaveText("Add some names first.");

    const names = ["Zoë & Bo", "x".repeat(70), ...Array.from({ length: 20 }, (_, i) => `N${i}`)];
    await nameBox(page).fill(names.join("\n"));
    await copyButton(page).click();
    await expect(linkStatus(page)).toContainText("first 20 of your 22 names");
    const [link] = await copied(page);
    expect(link).toMatch(/\/car-race-name-picker#names=/);

    // Let the typing debounce save first, or it can overwrite the next line.
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("raceNames"))).toContain("N0");
    await page.evaluate(() => window.localStorage.setItem("raceNames", "Mine\nAlso mine"));
    await page.goto("/");
    await page.goto(link);
    await expect(page.locator(".racer")).toHaveCount(20);
    expect((await nameBox(page).inputValue()).split("\n")).toEqual(
      ["Zoë & Bo", "x".repeat(60), ...Array.from({ length: 18 }, (_, i) => `N${i}`)]
    );
    expect(new URL(page.url()).hash).toBe("");
    // Opening a link does not overwrite the visitor's own saved names.
    expect(await page.evaluate(() => window.localStorage.getItem("raceNames"))).toBe("Mine\nAlso mine");
  });

  test("works when pasted into an open tab, keeps the query and shows markup as text", async ({ page }) => {
    await page.goto("/?notrack=1");
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, fragment([HOSTILE, "Bo"]));

    await expect(nameBox(page)).toHaveValue(`${HOSTILE}\nBo`);
    await expect(page.locator(".racer-name").first()).toHaveText(HOSTILE);
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    await expect.poll(() => page.url()).toMatch(/\/\?notrack=1$/);
  });

  test("ignores a link it cannot decode or that is too long", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/#names=%E0%A4%A");
    await expect(linkStatus(page)).toContainText("could not be read");
    await expect(nameBox(page)).toHaveValue("");

    await page.goto(`/car-race-name-picker#names=${"a".repeat(8001)}`);
    await expect(linkStatus(page)).toContainText("too long");
    await expect(nameBox(page)).toHaveValue("");
    expect(errors).toEqual([]);
  });

  // Serves the local app on the production hostname, where analytics is live,
  // with the analytics scripts replaced by ones that record what they can see.
  test("names in a link never reach analytics", async ({ page, baseURL }) => {
    const requests = [];
    const logs = [];
    page.on("console", (msg) => logs.push(msg.text()));
    page.on("request", (req) => requests.push(`${req.url()} ${req.postData() || ""} ${req.headers().referer || ""}`));
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
    await page.route(`${PRODUCTION}/**`, async (route) => {
      const url = route.request().url().replace(PRODUCTION, baseURL);
      await route.fulfill({ response: await route.fetch({ url }) });
    });
    const spy = `{
      window.__seen = window.__seen || [];
      const record = (e) => window.__seen.push(location.href + " " + ((e && e.newURL) || ""));
      record();
      window.addEventListener("popstate", record);
      window.addEventListener("hashchange", record);
    }`;
    for (const vendor of ["https://www.googletagmanager.com/**", "https://plausible.io/**"]) {
      await page.route(vendor, (route) => route.fulfill({ contentType: "text/javascript", body: spy }));
    }
    await stubClipboard(page);
    const everythingSeen = async () =>
      JSON.stringify(await page.evaluate(() => [window.__seen, window.dataLayer.map((a) => Array.from(a))]));

    await page.goto(`${PRODUCTION}/${fragment(["Secretname", "Otherperson"])}`);
    await expect(nameBox(page)).toHaveValue("Secretname\nOtherperson");
    await expect.poll(() => page.evaluate(() => (window.__seen || []).length)).toBeGreaterThanOrEqual(2);
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, fragment(["Thirdperson", "Fourthperson"]));
    await expect(nameBox(page)).toHaveValue("Thirdperson\nFourthperson");
    await copyButton(page).click();
    await expect(linkStatus(page)).toHaveText("Link copied.");
    await page.evaluate(() => (window.location.hash = "#won=Fifthperson&of=9"));
    await expect(page.locator("#sharedResult")).toContainText("Fifthperson");

    const seen = await everythingSeen();
    expect(seen).toContain("name_list");
    const others = [...requests.filter((r) => !r.startsWith(`${PRODUCTION}/#names=`)), ...logs].join("\n");
    for (const leak of ["names=", "won=", "Secretname", "Otherperson", "Thirdperson", "Fourthperson", "Fifthperson"]) {
      expect(seen).not.toContain(leak);
      expect(others).not.toContain(leak);
    }
  });
});
