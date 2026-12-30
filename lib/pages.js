// Landing pages rendered from index.html, so the app markup lives in one place.
// Copy here describes script.js behaviour; keep the two in step.
const SITE = "https://www.racingrandomselector.top";

const WINNER_FAQ = {
  q: "How is the winner picked?",
  a: "Before the countdown, the browser draws one winner using its cryptographic random number generator (crypto.getRandomValues), giving every entry the same chance. The race then plays out so that racer crosses the line first. The speed slider changes how long it takes, not the odds.",
};
const LIMIT_FAQ = {
  q: "How many names can I enter?",
  a: "At least 2. Up to 20 race. If you enter more, the winner is drawn from every entry, each with the same chance, and races 19 others picked at random.",
};
const PRIVACY_FAQ = {
  q: "Where do my names go?",
  a: "They are saved in this browser's local storage, along with any lists you save, so they are still there next visit and are shared between the race pages on this site. They are not sent to our server or to analytics. Names only leave your device if you use Share result (the winner's name) or Copy link with these names (your list, which anyone with the link can see).",
};

const PAGES = [
  {
    slug: "car-race-name-picker",
    theme: "cars",
    label: "Car race name picker",
    title: "Car Race Name Picker - Race Names to Pick a Winner",
    description:
      "Car race name picker: enter your names and watch them race as cars, trucks and motorbikes. One name is drawn at random as the winner. Free, no sign-up.",
    intro:
      "Put each name behind the wheel. Every entry gets a vehicle, from race car to tractor, and the one that takes the chequered flag is your pick.",
    steps: [
      "Type or paste one name per line in the Participants box.",
      "Set the race speed: slower for a drawn-out finish, faster for a quick decision.",
      "Press Start race and wait for the countdown.",
      "Read the winner under the track, then press Share result to send it on.",
    ],
    faqs: [
      WINNER_FAQ,
      {
        q: "Does a particular vehicle go faster?",
        a: "No. Vehicles are dealt out at random for looks only, so the tractor wins as often as the race car. With more than 10 names some vehicles appear twice; the name beside each one tells them apart.",
      },
      LIMIT_FAQ,
      PRIVACY_FAQ,
    ],
  },
  {
    slug: "random-race-generator",
    theme: null,
    label: "Random race generator",
    title: "Random Race Generator - Instant Field of Racers",
    description:
      "Random race generator: fill a field of 2 to 20 made-up racers in one click, then watch them race to a random winner. No names to type. Free, no sign-up.",
    intro:
      "No names handy? Choose a field size, generate a line-up of made-up racers and start the race. Edit any name first if you like.",
    steps: [
      "Choose how many racers you want, from 2 to 20.",
      "Press Fill a random field. This replaces whatever is in the Participants box.",
      "Press Start race and watch the field run.",
      "Fill the field again for a fresh line-up, or press Start race to rerun the same one.",
    ],
    faqs: [
      {
        q: "Are these real runners or horses?",
        a: "No. Each name is a random pairing of two words, such as Turbo Badger, and the race is for fun. It is not a form guide or a betting tool.",
      },
      WINNER_FAQ,
      {
        q: "Can I use it as a random number draw?",
        a: "Yes. Give each racer a number instead: replace the generated names with 1, 2, 3 and so on, one per line, up to 20.",
      },
      PRIVACY_FAQ,
    ],
    fieldControls: true,
  },
  {
    slug: "horse-race-name-picker",
    theme: "horses",
    label: "Horse race name picker",
    title: "Horse Race Name Picker - Random Draw and Draft Order",
    description:
      "Horse race name picker: enter your names, watch the horses run and get a random winner, plus finishing places for a draft order of up to 20. Free.",
    intro:
      "Every name gets a horse and a coloured lane. Run it to pick one winner, or read the finishing places to set a draft order for your league.",
    steps: [
      "Enter one name per line: managers, horses or whoever is in the draw.",
      "Press Start race. Each lane has its own colour and the horse carries the name.",
      "When every horse has finished, each one shows its place (1st, 2nd, 3rd and so on) on the track.",
      "For a draft order, press Copy finishing order before starting another race: race history keeps only the winner.",
    ],
    faqs: [
      WINNER_FAQ,
      {
        q: "Can I use this for a draft order?",
        a: "Yes. The track shows every finishing place after the race, and Copy finishing order copies them as a list. A race holds 20, so keep a draft to 20 names. Only 1st place is drawn with exactly equal odds; the other places come from each horse's random speed during the run. If your league wants equal odds for every pick, run one race per pick and press Remove winner and race again after each one.",
      },
      {
        q: "Why do some horses look the same?",
        a: "There are only a few horse emoji. Use the lane colour and the name to tell them apart. Colours repeat after 10 lanes.",
      },
      LIMIT_FAQ,
      PRIVACY_FAQ,
    ],
  },
];

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Throws at startup if index.html drifts, rather than serving home page tags.
const replaceRequired = (html, pattern, replacement) => {
  if (!pattern.test(html)) throw new Error(`index.html is missing ${pattern}`);
  return html.replace(pattern, replacement);
};

const setAttribute = (html, tagStart, attribute, value) =>
  replaceRequired(
    html,
    new RegExp(`(<${tagStart}[^>]*?\\s${attribute}=")[^"]*(")`),
    (_, before, after) => `${before}${escapeHtml(value)}${after}`
  );

const jsonLd = (page, url) =>
  JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: page.label,
    url,
    description: page.description,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  }).replace(/</g, "\\u003c");

const panel = (heading, body) => `
            <section class="panel-racing mt-8">
                <div class="bg-gradient-to-r from-secondary-50 to-white p-4 border-b border-secondary-200">
                    <h2 class="text-lg sm:text-xl font-bold text-secondary-800">${escapeHtml(heading)}</h2>
                </div>
                <div class="p-4 space-y-3 text-sm sm:text-base text-secondary-700">${body}</div>
            </section>`;

const content = (page) => {
  const steps = page.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("");
  const faqs = page.faqs
    .map(
      ({ q, a }) =>
        `<h3 class="font-semibold text-secondary-800">${escapeHtml(q)}</h3><p>${escapeHtml(a)}</p>`
    )
    .join("");
  const others = PAGES.filter((other) => other !== page)
    .map((other) => `<a href="/${other.slug}" class="underline">${escapeHtml(other.label)}</a>`)
    .join(" or the ");

  return [
    panel(
      `About this ${page.label.toLowerCase()}`,
      `<p>${escapeHtml(page.intro)}</p><p>Want something else? Try the ${others}.</p>`
    ),
    panel("How to use it", `<ol class="list-decimal pl-5 space-y-1">${steps}</ol>`),
    panel("Questions", faqs),
  ].join("");
};

const FIELD_CONTROLS = `
                            <div class="mb-3 flex flex-wrap items-center gap-2">
                                <label for="fieldSize" class="text-sm font-medium text-secondary-700">Racers (2-20)</label>
                                <input type="number" id="fieldSize" min="2" max="20" value="8" inputmode="numeric" class="w-20 rounded-lg border border-secondary-300 px-3 py-2 focus-racing">
                                <button type="button" id="fillField" class="btn-quiet text-sm px-3 py-2">🎲 Fill a random field</button>
                            </div>`;

const renderPage = (template, page) => {
  const url = `${SITE}/${page.slug}`;
  let html = replaceRequired(
    template,
    /<title>[^<]*<\/title>/,
    () => `<title>${escapeHtml(page.title)}</title>`
  );

  html = setAttribute(html, 'meta name="description"', "content", page.description);
  for (const prefix of ["og", "twitter"]) {
    html = setAttribute(html, `meta property="${prefix}:url"`, "content", url);
    html = setAttribute(html, `meta property="${prefix}:title"`, "content", page.title);
    html = setAttribute(html, `meta property="${prefix}:description"`, "content", page.description);
  }
  html = setAttribute(html, 'link rel="canonical"', "href", url);
  html = replaceRequired(html, /\n\s*<meta name="keywords"[^>]*>/, "");
  html = replaceRequired(
    html,
    /(<script type="application\/ld\+json">)[\s\S]*?(<\/script>)/,
    (_, open, close) => `${open}${jsonLd(page, url)}${close}`
  );
  html = replaceRequired(
    html,
    /<h1[^>]*>[\s\S]*?<\/h1>/,
    "" // the visible heading goes below the banner
  );
  html = replaceRequired(
    html,
    /<\/header>/,
    () =>
      `  <h1 class="mt-4 text-center text-2xl sm:text-3xl font-bold text-secondary-800">${escapeHtml(page.label)}</h1>\n        </header>`
  );
  const theme = page.theme ? ` data-theme="${escapeHtml(page.theme)}"` : "";
  html = replaceRequired(html, /<body /, `<body data-page="${escapeHtml(page.slug)}"${theme} `);
  html = replaceRequired(
    html,
    /<!-- page:field-controls -->/,
    () => (page.fieldControls ? FIELD_CONTROLS : "")
  );
  html = replaceRequired(html, /<!-- page:content -->/, () => content(page));
  return replaceRequired(
    html,
    new RegExp(`<a href="/${page.slug}"`),
    `<a aria-current="page" href="/${page.slug}"`
  );
};

module.exports = { PAGES, renderPage, escapeHtml };
