const { test, expect } = require("@playwright/test");

const SITE = "https://www.racingrandomselector.top";
const PAGES = [
  { path: "/car-race-name-picker", theme: "cars", h1: /car race name picker/i },
  { path: "/random-race-generator", theme: null, h1: /random race generator/i },
  { path: "/horse-race-name-picker", theme: "horses", h1: /horse race name picker/i },
];
const ANIMALS = ["🐱", "🐶", "🐰", "🐼", "🦊", "🐻", "🐨", "🐯", "🐵", "🐷"];
const RACERS = {
  cars: ["🏎️", "🚗", "🚕", "🚙", "🚓", "🚑", "🚒", "🚚", "🚜", "🏍️"],
  horses: ["🐎", "🐴", "🏇", "🦄"],
  animals: ANIMALS,
};

const phase = (page) => page.evaluate(() => window.__race.state.phase);
const racerEmojis = (page) => page.locator(".racer-animal").allTextContents();
const loadDemo = (page) => page.getByRole("button", { name: /load demo/i }).click();

const finishRace = async (page) => {
  await page.locator("#speedControl").fill("100");
  await page.getByRole("button", { name: /start race/i }).click();
  await expect.poll(() => phase(page), { timeout: 40_000 }).toBe("finished");
};

const collectLogs = (page) => {
  const logs = [];
  page.on("console", (msg) => logs.push(msg.text()));
  return logs;
};
const shareLogs = (logs) => logs.filter((l) => l.startsWith("[Analytics Event]: share"));

test.describe("Landing pages", () => {
  test("each page has its own title, description, canonical, social tags and visible h1", async ({ page }) => {
    const seen = { title: new Set(), description: new Set(), canonical: new Set(), h1: new Set() };
    for (const path of ["/", ...PAGES.map((p) => p.path)]) {
      const res = await page.goto(path);
      expect(res.status()).toBe(200);
      const meta = (selector) => page.locator(selector).getAttribute("content");
      const title = await page.title();
      const description = await meta('meta[name="description"]');
      const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
      expect(canonical).toBe(SITE + path);
      expect(await meta('meta[property="og:url"]')).toBe(canonical);
      expect(await meta('meta[property="twitter:url"]')).toBe(canonical);
      expect(await meta('meta[property="og:title"]')).toBe(title);
      expect(await meta('meta[property="twitter:title"]')).toBe(title);
      await expect(page.locator("h1")).toHaveCount(1);
      seen.title.add(title);
      seen.description.add(description);
      seen.canonical.add(canonical);
      seen.h1.add(await page.locator("h1").textContent());
    }
    for (const values of Object.values(seen)) expect(values.size).toBe(PAGES.length + 1);
  });

  for (const { path, theme, h1 } of PAGES) {
    test(`${path} has a working, themed app and links to the other pages`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator("h1")).toHaveText(h1);
      await loadDemo(page);
      const emojis = await racerEmojis(page);
      expect(emojis).toHaveLength(10);
      for (const emoji of emojis) expect(RACERS[theme || "animals"]).toContain(emoji);
      for (const other of ["/", ...PAGES.map((p) => p.path)].filter((p) => p !== path)) {
        expect(await page.locator(`footer a[href="${other}"]`).count()).toBe(1);
      }
      expect(errors).toEqual([]);
    });

    test(`${path}/ with a trailing slash still loads styles and script`, async ({ page }) => {
      const res = await page.goto(`${path}/`);
      expect(res.status()).toBe(200);
      await expect.poll(() => page.evaluate(() => Boolean(window.__race))).toBe(true);
    });
  }

  test("home page keeps the animal racers and links to the pages", async ({ page }) => {
    await page.goto("/");
    await loadDemo(page);
    for (const emoji of await racerEmojis(page)) expect(ANIMALS).toContain(emoji);
    expect(await page.locator("body").getAttribute("data-theme")).toBeNull();
    await expect(page.locator("#fillField")).toHaveCount(0);
    for (const { path } of PAGES) await expect(page.locator(`footer a[href="${path}"]`)).toBeVisible();
  });

  test("horse lanes are told apart by colour", async ({ page }) => {
    await page.goto("/horse-race-name-picker");
    await loadDemo(page);
    const colours = await page
      .locator(".race-lane")
      .evaluateAll((lanes) => lanes.map((lane) => lane.style.background));
    expect(new Set(colours.filter(Boolean)).size).toBe(10);
  });

  test("random race page fills the chosen number of unique made-up racers", async ({ page }) => {
    await page.goto("/random-race-generator");
    for (const [input, expected] of [["2", 2], ["20", 20], ["99", 20], ["", 8]]) {
      await page.locator("#fieldSize").fill(input);
      await page.locator("#fillField").click();
      const names = (await page.locator("#nameInput").inputValue()).split("\n");
      expect(names).toHaveLength(expected);
      expect(new Set(names).size).toBe(expected);
      await expect(page.locator(".racer")).toHaveCount(expected);
    }
    await page.getByRole("button", { name: /start race/i }).click();
    await expect(page.locator("#fillField")).toBeDisabled();
  });

  test("long names stay on the track at 375px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/random-race-generator");
    await page.locator("#nameInput").fill("Midnight Tornado\nElectric Whisker\nThunder Pancake");
    await finishRace(page);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const edge = document.querySelector(".finish-line").getBoundingClientRect().right;
          return [...document.querySelectorAll(".racer-chip")].filter(
            (chip) => chip.getBoundingClientRect().right > edge
          ).length;
        })
      )
      .toBe(0);
  });

  test("unknown paths next to the pages are still 404", async ({ request }) => {
    expect((await request.get("/car-race-name-picker/extra")).status()).toBe(404);
    expect((await request.get("/team-picker")).status()).toBe(404);
  });

  test("sitemap lists every canonical URL", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(["/", ...PAGES.map((p) => p.path)].map((p) => SITE + p));
    for (const { path } of PAGES) {
      expect(xml).toContain(`<loc>${SITE}${path}</loc>\n    <lastmod>2026-12-27</lastmod>`);
    }
  });
});

test.describe("Share result", () => {
  const stub = (page, shareMode) =>
    page.addInitScript((mode) => {
      window.__shared = [];
      window.__copied = [];
      const share =
        mode === "none"
          ? undefined
          : async (data) => {
              if (mode === "cancel") throw new DOMException("cancelled", "AbortError");
              window.__shared.push(data);
            };
      Object.defineProperty(navigator, "share", { configurable: true, value: share });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text) => window.__copied.push(text) },
      });
    }, shareMode);

  const winnerName = (page) =>
    page.evaluate(() => window.__race.state.participants[window.__race.state.finishOrder[0]].name);

  const raceAndShare = async (page, path) => {
    await page.goto(path);
    await loadDemo(page);
    await finishRace(page);
    await page.getByRole("button", { name: /share result/i }).click();
  };

  test("copies to the clipboard and announces it when navigator.share is missing", async ({ page }) => {
    const logs = collectLogs(page);
    await stub(page, "none");
    await raceAndShare(page, "/car-race-name-picker?notrack=0");
    const name = await winnerName(page);

    await expect(page.locator("#shareStatus")).toBeVisible();
    await expect(page.locator("#shareStatus")).toContainText(/copied/i);
    await expect(page.locator("#raceStatus")).toContainText(/copied/i);

    const [copied] = await page.evaluate(() => window.__copied);
    expect(copied).toContain(name);
    expect(copied).toMatch(/http:\/\/localhost:\d+\/car-race-name-picker#won=[^&\s]+&of=10$/);

    await expect.poll(() => shareLogs(logs).length).toBe(1);
    expect(shareLogs(logs)[0]).not.toContain(name);
    expect(shareLogs(logs)[0]).toContain("clipboard");
    expect(shareLogs(logs)[0]).toContain("race_result");
  });

  test("uses navigator.share when available", async ({ page }) => {
    const logs = collectLogs(page);
    await stub(page, "ok");
    await raceAndShare(page, "/");
    const name = await winnerName(page);

    await expect.poll(() => shareLogs(logs).length).toBe(1);
    const [data] = await page.evaluate(() => window.__shared);
    expect(data.text).toContain(name);
    expect(data.url).toMatch(/^http:\/\/localhost:\d+\/#won=[^&]+&of=10$/);
    expect(shareLogs(logs)[0]).toContain("native");
    expect(shareLogs(logs)[0]).not.toContain(name);
  });

  test("a cancelled share is neither an error nor tracked", async ({ page }) => {
    const logs = collectLogs(page);
    await stub(page, "cancel");
    await raceAndShare(page, "/");
    await page.waitForTimeout(500);

    await expect(page.locator("#shareStatus")).toHaveText("");
    expect(await page.evaluate(() => window.__copied)).toEqual([]);
    expect(shareLogs(logs)).toEqual([]);
    expect(logs.join("\n")).not.toMatch(/selection_error|AbortError/);
  });
});

test.describe("No-track switch", () => {
  const disabled = (page) => page.evaluate(() => window["ga-disable-G-Y2F57YEMR3"] === true);
  const asHuman = (page) =>
    page.addInitScript(() => {
      Object.defineProperty(Object.getPrototypeOf(navigator), "webdriver", { get: () => false });
    });

  test("automated browsers are never tracked", async ({ page }) => {
    await page.goto("/");
    expect(await disabled(page)).toBe(true);
  });

  test("?notrack=1 sticks until ?notrack=0", async ({ page }) => {
    await asHuman(page);
    await page.goto("/");
    expect(await disabled(page)).toBe(false);
    await page.goto("/?notrack=1");
    expect(await disabled(page)).toBe(true);
    await page.goto("/car-race-name-picker");
    expect(await disabled(page)).toBe(true);
    await page.goto("/?notrack=0");
    expect(await disabled(page)).toBe(false);
    await page.goto("/");
    expect(await disabled(page)).toBe(false);
  });

  test("blocked storage does not break the page", async ({ page }) => {
    await asHuman(page);
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/?notrack=1");
    expect(await disabled(page)).toBe(true);
    expect(errors).toEqual([]);
  });
});
