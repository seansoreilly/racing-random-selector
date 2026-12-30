const getOrdinalSuffix = (num) => {
  const j = num % 10, k = num % 100;
  if (j === 1 && k !== 11) return "st";
  if (j === 2 && k !== 12) return "nd";
  if (j === 3 && k !== 13) return "rd";
  return "th";
};

// textContent/innerHTML only escapes & < >, so quotes are escaped explicitly:
// values are also interpolated into attribute values (e.g. style="...").
const escapeHtml = (str) => {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
};

// Palette tokens mirrored from tailwind.config.js (script.js runs without a bundler).
const TOKENS = {
  RACING_BLACK: "#1F2937",
  RACING_WHITE: "#F9FAFB",
  RACING_GREEN: "#10B981",
  RACING_BLUE: "#3B82F6",
  SECONDARY_50: "#F8FAFC",
  SECONDARY_200: "#E2E8F0"
};

const DEFAULT_COLOR = TOKENS.RACING_BLUE;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

// One name per line. A list typed on a single line may use commas instead;
// with more than one line, commas stay part of the names.
const splitNames = (text) => {
  const lines = text.trim().split("\n");
  const parts = lines.length === 1 ? lines[0].split(",") : lines;
  return parts.map(name => name.trim()).filter(Boolean);
};

// Colours come from localStorage (untrusted); only accept #rgb / #rrggbb.
const safeColor = (value) =>
  typeof value === "string" && HEX_COLOR_PATTERN.test(value) ? value : DEFAULT_COLOR;

/* ---------------- Analytics (GA4) ---------------------------------
 * Events are only sent from the production hostnames so localhost and
 * preview deployments stay out of GA; elsewhere they are logged instead.
 * The gtag config in index.html is gated by the same hostnames. */
const PRODUCTION_HOSTNAMES = ["www.racingrandomselector.top", "racingrandomselector.top"];

const track = (eventName, params = {}) => {
  if (!PRODUCTION_HOSTNAMES.includes(window.location.hostname) || typeof window.gtag !== "function") {
    console.log(`[Analytics Event]: ${eventName}`, params);
    return;
  }
  try {
    window.gtag("event", eventName, params);
  } catch (error) {
    console.error(`[Analytics]: Failed to track event "${eventName}":`, error);
  }
};

let buildInfo = null;

const fetchBuildInfo = async () => {
  try {
    const response = await fetch("/api/build-info");
    if (response.ok) {
      buildInfo = await response.json();
      console.log("Build info loaded:", buildInfo);
      displayBuildInfo();
    }
  } catch (error) {
    console.warn("Error fetching build info:", error);
  }
};

const buildInfoMarkup = (commitHash) =>
  `Build: <span class="build-hash">${escapeHtml(commitHash)}</span>`;

const displayBuildInfo = () => {
  if (!buildInfo) return;

  const buildInfoElement = document.createElement("div");
  buildInfoElement.className = "build-info";
  buildInfoElement.innerHTML = `
    <div class="build-info-content">
      ${buildInfoMarkup(buildInfo.commitHash)}
    </div>
  `;

  const footer = document.querySelector("footer");
  if (footer) footer.appendChild(buildInfoElement);
};

/* ------------------------------------------------------------------ *
 * Timer controller — owns every timer the race schedules so that any
 * reset/cleanup can cancel all pending work (audit item 2).
 * ------------------------------------------------------------------ */
const createTimerController = () => {
  const timeouts = new Set();
  const intervals = new Set();
  const frames = new Set();

  return {
    setTimeout(fn, ms) {
      const id = window.setTimeout(() => {
        timeouts.delete(id);
        fn();
      }, ms);
      timeouts.add(id);
      return id;
    },
    setInterval(fn, ms) {
      const id = window.setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    requestAnimationFrame(fn) {
      const id = window.requestAnimationFrame((t) => {
        frames.delete(id);
        fn(t);
      });
      frames.add(id);
      return id;
    },
    clearTimeout(id) {
      if (id == null) return;
      timeouts.delete(id);
      window.clearTimeout(id);
    },
    clearInterval(id) {
      if (id == null) return;
      intervals.delete(id);
      window.clearInterval(id);
    },
    cancelAnimationFrame(id) {
      if (id == null) return;
      frames.delete(id);
      window.cancelAnimationFrame(id);
    },
    cancelAll() {
      timeouts.forEach(id => window.clearTimeout(id));
      intervals.forEach(id => window.clearInterval(id));
      frames.forEach(id => window.cancelAnimationFrame(id));
      timeouts.clear();
      intervals.clear();
      frames.clear();
    }
  };
};

/* ------------------------------------------------------------------ *
 * Fair draw: an integer in [0, n) from crypto.getRandomValues. Values past
 * the last full multiple of n are redrawn, so no result is favoured. The
 * attempt cap guarantees it terminates (reaching it is not realistically
 * possible with a working generator).
 * ------------------------------------------------------------------ */
const UINT32_RANGE = 2 ** 32;
const MAX_DRAW_ATTEMPTS = 100;

const randomInt = (n, fill = (buffer) => window.crypto.getRandomValues(buffer)) => {
  const limit = UINT32_RANGE - (UINT32_RANGE % n);
  const buffer = new Uint32Array(1);
  for (let attempt = 0; attempt < MAX_DRAW_ATTEMPTS; attempt++) {
    fill(buffer);
    if (buffer[0] < limit) break;
  }
  return buffer[0] % n;
};

/* ------------------------------------------------------------------ *
 * Pure race engine (audit items 7 & 8).
 *
 * Winner contract: the winner is preselected before the race starts and
 * is guaranteed to cross the finish line first. Two mechanisms enforce
 * it, in order:
 *   1. Soft — the winner keeps pace with the field and gets a closing
 *      surge over the last stretch, so it usually leads on merit and
 *      the race reads naturally.
 *   2. Hard — non-winners are clamped just short of the line until the
 *      selected winner has crossed. This is the airtight guarantee that
 *      random bursts and catch-up multipliers can never break.
 *
 * `advanceRace` is pure w.r.t. the DOM: it only mutates the race state
 * it is handed and takes its randomness from the injected `rng`, so it
 * is deterministic under test.
 * ------------------------------------------------------------------ */
const RACE_ENGINE = {
  START_X: 20,
  TICK_MS: 48,
  // How long the winner takes to cross, whatever the track width:
  // [speed slider value, milliseconds], joined by straight lines.
  DURATIONS: [[0, 10000], [70, 4600], [100, 2800]],
  CATCHUP_GAP_RATIO: 0.3,
  // Winner keeps pace with the quicker half of the field...
  WINNER_PACE: 1.25,
  // ...then surges over the closing stretch.
  WINNER_SURGE_FROM: 0.6,
  WINNER_SURGE: 1.35,
  // How far short of the line every non-winner stops, so the winner is always
  // the racer furthest forward. All chips share one width, so comparing x
  // compares their front edges.
  HOLD_BACK_PX: 12
};

const raceDurationMs = (speedSetting) => {
  const points = RACE_ENGINE.DURATIONS;
  const next = points.findIndex(([value]) => value >= speedSetting);
  if (next <= 0) return points[next === 0 ? 0 : points.length - 1][1];
  const [fromValue, fromMs] = points[next - 1];
  const [toValue, toMs] = points[next];
  return fromMs + (toMs - fromMs) * (speedSetting - fromValue) / (toValue - fromValue);
};

// Base step per tick that brings the winner home in the target time: its
// average pace is WINNER_PACE * 1.1, surging over the last stretch.
const baseStep = (travel, speedSetting) => {
  const { WINNER_PACE, WINNER_SURGE_FROM, WINNER_SURGE, TICK_MS } = RACE_ENGINE;
  const effort = WINNER_SURGE_FROM + (1 - WINNER_SURGE_FROM) / WINNER_SURGE;
  const ticks = raceDurationMs(speedSetting) / TICK_MS;
  return travel * effort / (WINNER_PACE * 1.1 * ticks);
};

const advanceRace = (race, rng) => {
  const { participants, finishLine, speedSetting } = race;
  const travel = finishLine - RACE_ENGINE.START_X;
  const step = baseStep(travel, speedSetting);

  // Leader is computed once per tick rather than once per participant.
  let leaderX = -Infinity;
  for (let i = 0; i < participants.length; i++) {
    if (participants[i].x > leaderX) leaderX = participants[i].x;
  }

  const winnerFinished = participants.some(p => p.winning && p.finished);
  const newlyFinished = [];

  for (let i = 0; i < participants.length; i++) {
    const participant = participants[i];
    if (participant.finished) continue;

    let maxSpeed = step;

    if (participant.winning) {
      maxSpeed *= RACE_ENGINE.WINNER_PACE * (1.05 + rng() * 0.1);
      if ((participant.x - RACE_ENGINE.START_X) / travel > RACE_ENGINE.WINNER_SURGE_FROM) maxSpeed *= RACE_ENGINE.WINNER_SURGE;
    } else {
      maxSpeed *= participant.baseSpeed;
      if (rng() < 0.05) maxSpeed *= 1.5;
      if (leaderX - participant.x > travel * RACE_ENGINE.CATCHUP_GAP_RATIO) maxSpeed *= 1.2;
    }

    participant.x += maxSpeed * (0.8 + rng() * 0.4);

    // Winner contract: nobody may cross before the selected winner does.
    if (!participant.winning && !winnerFinished) {
      const ceiling = finishLine - RACE_ENGINE.HOLD_BACK_PX;
      if (participant.x > ceiling) participant.x = ceiling;
    }

    // Non-winners only finish once the winner has, and stop just short.
    const stop = participant.winning ? finishLine : finishLine - RACE_ENGINE.HOLD_BACK_PX;
    if ((participant.winning || winnerFinished) && participant.x >= stop) {
      participant.x = stop;
      participant.finished = true;
      newlyFinished.push(participant);
    }
  }

  // Stable finish ordering for racers crossing on the same tick.
  newlyFinished.sort((a, b) => (a.winning === b.winning ? 0 : a.winning ? -1 : 1));
  newlyFinished.forEach(participant => {
    if (!race.finishOrder.includes(participant.laneIndex)) {
      race.finishOrder.push(participant.laneIndex);
    }
  });

  race.allFinished = participants.every(p => p.finished);

  return { newlyFinished, allFinished: race.allFinished };
};

const rankParticipants = (race) => {
  const finished = race.finishOrder.map(index => race.participants[index]);
  const running = race.participants.filter(p => !p.finished).sort((a, b) => b.x - a.x);
  return [...finished, ...running];
};

document.addEventListener("DOMContentLoaded", () => {
  fetchBuildInfo();

  // DOM Elements
  const elements = {
    nameInput: document.getElementById("nameInput"),
    startRaceBtn: document.getElementById("startRace"),
    speedControl: document.getElementById("speedControl"),
    speedValue: document.getElementById("speedValue"),
    winnerDisplay: document.getElementById("winner"),
    resultsContainer: document.getElementById("resultsContainer"),
    raceTrackContainer: document.getElementById("raceTrackContainer"),
    raceLanes: document.getElementById("raceLanes"),
    countdownOverlay: document.getElementById("countdownOverlay"),
    countdownDisplay: document.querySelector("#countdownOverlay .countdown-display"),
    raceStatus: document.getElementById("raceStatus"),
    raceChip: document.getElementById("raceChip"),
    // Only present on the random race generator page.
    fieldSize: document.getElementById("fieldSize"),
    fillFieldBtn: document.getElementById("fillField"),
    sharedResult: document.getElementById("sharedResult"),
    sharedResultText: document.getElementById("sharedResultText"),
    limitNotice: document.getElementById("limitNotice"),
    formError: document.getElementById("formError"),
    listControls: document.getElementById("listControls"),
    listName: document.getElementById("listName"),
    saveListBtn: document.getElementById("saveList"),
    savedLists: document.getElementById("savedLists"),
    listStatus: document.getElementById("listStatus"),
    copyLinkBtn: document.getElementById("copyNamesLink"),
    linkStatus: document.getElementById("linkStatus")
  };

  const timers = createTimerController();

  // Race phases (audit item 9): idle -> countdown -> running -> finished
  const PHASE = { IDLE: "idle", COUNTDOWN: "countdown", RUNNING: "running", FINISHED: "finished" };

  // Race state
  const state = {
    phase: PHASE.IDLE,
    participants: [],
    nodes: [],
    selectedWinner: 0,
    entryCount: 0, // everyone in the draw, which can be more than race
    countdown: 3,
    finishLine: 0,
    speedSetting: 70,
    namesSource: "typed",
    randomField: "",
    finishOrder: [],
    allFinished: false,
    raceInterval: null,
    raceStartedAt: 0,
    ticks: 0,
    history: []
  };

  // Constants
  const CONFIG = {
    // Gap between the winner's front edge and the end of the lane.
    FINISH_GAP: 2,
    MIN_TRAVEL: 40,
    MAX_PARTICIPANTS: 20,
    COUNTDOWN_STEP_MS: 600,
    // Most ticks made up at once after the browser has stalled the timer.
    MAX_CATCH_UP: 20,
    // Lanes shrink to fit the screen, down to the smallest that stays legible.
    MAX_LANE_HEIGHT: 64,
    MIN_LANE_HEIGHT: 32,
    COMPACT_BELOW: 44,
    LANE_GAP: 4,
    TRACK_PADDING: 28,
    // Screen height to leave for the result under the track.
    RESULT_HEIGHT: 250,
    MIN_TRACK_HEIGHT: 240,
    START_X: RACE_ENGINE.START_X,
    HISTORY_LIMIT: 50,
    HISTORY_VERSION: 1,
    MAX_LISTS: 10,
    MAX_LIST_NAME: 40,
    MAX_LIST_CHARS: 4000,
    MAX_LINK_NAME: 60,
    MAX_LINK_CHARS: 8000,
    IDLE_TRACK_BACKGROUND: `linear-gradient(135deg, ${TOKENS.SECONDARY_50}, ${TOKENS.SECONDARY_200})`,
    RACING_TRACK_BACKGROUND: `repeating-linear-gradient(
      90deg,
      ${TOKENS.RACING_WHITE} 0px,
      ${TOKENS.RACING_WHITE} 20px,
      ${TOKENS.RACING_BLACK} 20px,
      ${TOKENS.RACING_BLACK} 40px
    )`
  };

  const DATA = {
    sampleNames: ["Lightning", "Thunder", "Blaze", "Zoom", "Flash", "Bolt", "Dash", "Rocket", "Speedy", "Swift"],
    characterSet: [
      { name: "cat", emoji: "🐱" }, { name: "dog", emoji: "🐶" }, { name: "rabbit", emoji: "🐰" },
      { name: "panda", emoji: "🐼" }, { name: "fox", emoji: "🦊" }, { name: "bear", emoji: "🐻" },
      { name: "koala", emoji: "🐨" }, { name: "tiger", emoji: "🐯" }, { name: "monkey", emoji: "🐵" }, { name: "pig", emoji: "🐷" }
    ],
    colorPalette: ["#FFB3BA", "#BAFFC9", "#BAE1FF", "#FFFFBA", "#FFD1FF", "#FFDFBA", "#C9BAFF", "#BAFFFF", "#F0BAFF", "#BAFFE0"],
    themes: {
      cars: ["🏎️", "🚗", "🚕", "🚙", "🚓", "🚑", "🚒", "🚚", "🚜", "🏍️"].map(emoji => ({ emoji })),
      horses: ["🐎", "🐴", "🏇", "🦄"].map(emoji => ({ emoji }))
    },
    // Paired up into made-up racer names for the random race generator.
    nameStarts: ["Turbo", "Rusty", "Cosmic", "Lucky", "Midnight", "Thunder", "Sneaky", "Golden", "Wobbly", "Electric",
      "Dusty", "Mighty", "Jolly", "Silver", "Rapid", "Peppy", "Crimson", "Dizzy", "Nimble", "Atomic"],
    nameEnds: ["Badger", "Comet", "Biscuit", "Falcon", "Noodle", "Rocket", "Wombat", "Pickle", "Bandit", "Gecko",
      "Whisker", "Meteor", "Muffin", "Otter", "Spark", "Yeti", "Pepper", "Galah", "Tornado", "Pancake"]
  };

  // Landing pages pick their racers with <body data-theme>; default is animals.
  const theme = document.body.dataset.theme;

  const SPEED_LABELS = ["Slow", "Medium", "Fast", "Super Fast"];

  /* ---------------- Phase-driven UI rendering (audit item 9) ------- */

  const announce = (message) => {
    if (elements.raceStatus) elements.raceStatus.textContent = message;
  };

  const CHIP_TEXT = {
    [PHASE.IDLE]: "Ready to race",
    [PHASE.COUNTDOWN]: "On your marks…",
    [PHASE.RUNNING]: "Racing!",
    [PHASE.FINISHED]: "Race complete"
  };

  const renderPhase = () => {
    const busy = state.phase === PHASE.COUNTDOWN || state.phase === PHASE.RUNNING;

    if (elements.raceChip) elements.raceChip.textContent = CHIP_TEXT[state.phase];

    // aria-disabled, not disabled: the button keeps focus while the race runs.
    elements.startRaceBtn.setAttribute("aria-disabled", String(busy));
    elements.speedControl.disabled = busy;
    elements.nameInput.disabled = busy;
    if (elements.fillFieldBtn) elements.fillFieldBtn.disabled = busy;
    elements.listControls.disabled = busy;

    const showCountdown = state.phase === PHASE.COUNTDOWN;
    elements.countdownOverlay.classList.toggle("hidden", !showCountdown);
    elements.countdownOverlay.style.display = showCountdown ? "flex" : "none";

    const showWinner = state.phase === PHASE.FINISHED;
    elements.winnerDisplay.classList.toggle("hidden", !showWinner);
    elements.winnerDisplay.classList.toggle("show", showWinner);
    elements.winnerDisplay.style.display = showWinner ? "block" : "none";

    elements.raceTrackContainer.style.background =
      state.phase === PHASE.RUNNING ? CONFIG.RACING_TRACK_BACKGROUND : CONFIG.IDLE_TRACK_BACKGROUND;
  };

  const setPhase = (phase) => {
    state.phase = phase;
    renderPhase();
  };

  /* ---------------- Form rendering (audit item 14) ----------------- */

  const speedLabelFor = (value) => SPEED_LABELS[Math.min(Math.floor(value / 25), SPEED_LABELS.length - 1)];
  // Low-cardinality GA param value: "slow" | "medium" | "fast" | "super_fast".
  const speedLabel = () => speedLabelFor(state.speedSetting).toLowerCase().replace(" ", "_");

  const renderSpeedValue = () => {
    const value = Number(elements.speedControl.value);
    state.speedSetting = value;
    elements.speedValue.textContent = speedLabelFor(value);
  };

  const renderLimitNotice = () => {
    const count = splitNames(elements.nameInput.value).length;
    elements.limitNotice.textContent = count > CONFIG.MAX_PARTICIPANTS
      ? `${count} names: the winner is drawn from all of them, and ${CONFIG.MAX_PARTICIPANTS} race`
      : "";
  };

  const renderNames = (value) => {
    elements.nameInput.value = value == null ? "" : String(value);
    renderLimitNotice();
  };

  const initSpeedControl = () => {
    elements.speedControl.addEventListener("input", renderSpeedValue);
    renderSpeedValue();
  };

  const parseNames = () => {
    const rawInput = elements.nameInput.value.trim();
    if (!rawInput) throw new Error("No names entered");
    return splitNames(rawInput);
  };

  const showError = (message) => {
    elements.formError.textContent = message;
  };

  /* ---------------- Participant setup ------------------------------ */

  const shuffle = (items) => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  // The draw. Every entry has the same chance of winning; if there are more
  // than can race, the winner runs against others picked at random, in list order.
  const drawField = (names) => {
    const winner = randomInt(names.length);
    let entries = names.map((_, index) => index);
    if (names.length > CONFIG.MAX_PARTICIPANTS) {
      const others = shuffle(entries.filter(index => index !== winner));
      entries = [winner, ...others.slice(0, CONFIG.MAX_PARTICIPANTS - 1)].sort((a, b) => a - b);
    }
    return {
      field: entries.map(entry => ({ name: names[entry], entry })),
      winnerLane: entries.indexOf(winner)
    };
  };

  const initializeParticipants = (names) => {
    state.participants = [];
    state.nodes = [];
    elements.raceLanes.innerHTML = "";
    const { field, winnerLane } = drawField(names);
    state.entryCount = names.length;
    state.selectedWinner = winnerLane;
    const laneHeight = calculateLaneHeight(field.length);

    // Shuffled so each racer gets a unique character while there are enough.
    const availableCharacters = shuffle(DATA.themes[theme] || DATA.characterSet);

    field.forEach(({ name, entry }, index) => {
      const color = DATA.colorPalette[index % DATA.colorPalette.length];
      const character = availableCharacters[index % availableCharacters.length];

      const participant = {
        name, entry, color, emoji: character.emoji, x: CONFIG.START_X,
        y: index * laneHeight + laneHeight / 2, speed: 0,
        baseSpeed: 1 + Math.random() * 0.5, finished: false,
        winning: index === state.selectedWinner,
        laneIndex: index
      };

      state.participants.push(participant);

      const lane = createLaneElement(laneHeight, index, name, color, character.emoji);
      elements.raceLanes.appendChild(lane);
    });

    document.querySelectorAll(".background-element").forEach(el => el.remove());
    fitTrack();
    renderRacers();
  };

  // Cache DOM references at initialization (audit item 13).
  const createLaneElement = (laneHeight, index, name, color, emoji) => {
    const lane = document.createElement("div");
    lane.className = "race-lane";
    lane.style.height = `${laneHeight}px`;
    // Horse emoji look alike, so the lane itself carries the colour.
    if (theme === "horses") lane.style.background = color;

    const racer = document.createElement("div");
    racer.className = "racer";
    racer.id = `racer-${index}`;
    // `.racer` is the positioned element, so it is what we animate.
    racer.style.transform = `translateX(${CONFIG.START_X}px) translateZ(0)`;

    // Emoji + name ride together in one chip, so no tether is needed.
    const animalContainer = document.createElement("div");
    animalContainer.className = "car-container racer-chip";

    const animal = document.createElement("div");
    animal.className = "racer-animal";
    animal.textContent = emoji;
    animal.style.color = color;

    const nameLabel = document.createElement("div");
    nameLabel.className = "racer-name";
    nameLabel.id = `name-${index}`;
    nameLabel.textContent = name;
    nameLabel.title = name;

    animalContainer.append(animal, nameLabel);
    racer.appendChild(animalContainer);
    lane.appendChild(racer);

    state.nodes.push({ lane, racer, animalContainer, animal, nameLabel, placeLabel: null });

    return lane;
  };

  const calculateLaneHeight = (participantCount) => {
    const gaps = Math.max(0, participantCount - 1) * CONFIG.LANE_GAP;
    const free = window.innerHeight - CONFIG.RESULT_HEIGHT - CONFIG.TRACK_PADDING - gaps;
    const lane = Math.min(CONFIG.MAX_LANE_HEIGHT,
      Math.max(CONFIG.MIN_LANE_HEIGHT, Math.floor(free / participantCount)));
    const height = Math.max(participantCount * lane + gaps + CONFIG.TRACK_PADDING, CONFIG.MIN_TRACK_HEIGHT);
    elements.raceTrackContainer.style.height = `${height}px`;
    elements.raceTrackContainer.classList.toggle("race-track--compact", lane < CONFIG.COMPACT_BELOW);
    return lane;
  };

  /* ---------------- Keeping the race on screen --------------------- */

  const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const scrollPage = (top) =>
    window.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });

  // Layout position, which ignores the banner's bounce-in transform.
  const pageTop = (element) => {
    let top = 0;
    for (let node = element; node; node = node.offsetParent) top += node.offsetTop;
    return top;
  };

  const showTrack = () => scrollPage(pageTop(elements.raceTrackContainer) - 8);

  const showResult = () => {
    const bottom = pageTop(elements.winnerDisplay) + elements.winnerDisplay.offsetHeight + 8;
    const top = pageTop(elements.raceTrackContainer) - 8;
    // As much of the track as fits above the whole result.
    scrollPage(Math.max(top, bottom - window.innerHeight));
  };

  const createDust = (racerIndex) => {
    const nodes = state.nodes[racerIndex];
    if (!nodes) return;

    const dust = document.createElement("div");
    dust.className = "running-dust";

    const animalRect = nodes.animalContainer.getBoundingClientRect();
    const containerRect = elements.raceTrackContainer.getBoundingClientRect();

    const size = 3 + Math.random() * 7;
    const opacity = 0.3 + Math.random() * 0.3;

    dust.style.cssText = `
      position: absolute;
      border-radius: 50%;
      pointer-events: none;
      z-index: 4;
      left: ${animalRect.left - containerRect.left - 10 + Math.random() * 4}px;
      top: ${animalRect.top - containerRect.top + animalRect.height / 2 + 5}px;
      width: ${size}px; height: ${size}px;
      background-color: rgba(150, 150, 150, ${opacity});
      transition: all 0.3s ease-out;
    `;

    elements.raceTrackContainer.appendChild(dust);

    timers.setTimeout(() => {
      dust.style.transform = `translate(-${10 + Math.random() * 15}px, -${Math.random() * 10}px) scale(${1 + Math.random()})`;
      dust.style.opacity = "0";
    }, 10);

    timers.setTimeout(() => dust.remove(), 350);
  };

  /* ---------------- Rendering the race ----------------------------- */

  // Every chip gets the width of the widest one (long names are cut off with
  // an ellipsis by CSS), and the finish line is where that shared front edge
  // reaches the end of the lane.
  const fitTrack = () => {
    const chips = state.nodes.map(nodes => nodes.animalContainer);
    if (chips.length === 0) return;

    chips.forEach(chip => { chip.style.width = ""; });
    const width = Math.ceil(Math.max(...chips.map(chip => chip.getBoundingClientRect().width)));
    chips.forEach(chip => { chip.style.width = `${width}px`; });

    state.finishLine = Math.max(
      state.nodes[0].lane.clientWidth - width - CONFIG.FINISH_GAP,
      CONFIG.START_X + CONFIG.MIN_TRAVEL
    );
  };

  // Refits after the layout changes, keeping each racer's share of the track.
  const refitTrack = () => {
    const before = state.finishLine - CONFIG.START_X;
    fitTrack();
    const ratio = (state.finishLine - CONFIG.START_X) / before;
    state.participants.forEach(p => { p.x = CONFIG.START_X + (p.x - CONFIG.START_X) * ratio; });
    renderRacers();
  };

  const renderRacers = () => {
    for (let i = 0; i < state.participants.length; i++) {
      const nodes = state.nodes[i];
      if (!nodes) continue;
      nodes.racer.style.transform = `translateX(${state.participants[i].x}px) translateZ(0)`;
    }
  };

  const renderPlaces = () => {
    const ranked = rankParticipants(state);

    for (let place = 0; place < ranked.length; place++) {
      const participant = ranked[place];
      const nodes = state.nodes[participant.laneIndex];
      if (!nodes) continue;

      const color = (place === 0 && !participant.finished) ? TOKENS.RACING_GREEN : participant.color;
      if (nodes.animal && nodes.animal.style.color !== color) nodes.animal.style.color = color;

      if (!nodes.placeLabel) {
        nodes.placeLabel = document.createElement("div");
        nodes.placeLabel.className = "place-label";
        nodes.racer.appendChild(nodes.placeLabel);
      }
      const label = `${place + 1}${getOrdinalSuffix(place + 1)}`;
      if (nodes.placeLabel.textContent !== label) nodes.placeLabel.textContent = label;
      nodes.placeLabel.classList.toggle("place-label--first", place === 0);
    }
  };

  // Runs on after the winner is announced, until everyone is home.
  const raceTick = () => {
    if (state.raceInterval === null) return;

    const due = Math.floor((performance.now() - state.raceStartedAt) / RACE_ENGINE.TICK_MS);
    const steps = Math.min(due - state.ticks, CONFIG.MAX_CATCH_UP);
    if (steps <= 0) return;
    state.ticks = due;

    const newlyFinished = [];
    for (let i = 0; i < steps && !state.allFinished; i++) {
      newlyFinished.push(...advanceRace(state, Math.random).newlyFinished);
    }

    newlyFinished.forEach(participant => {
      const nodes = state.nodes[participant.laneIndex];
      if (!nodes) return;
      nodes.racer.classList.remove("running");
      if (state.finishOrder[0] === participant.laneIndex) {
        nodes.racer.classList.add("winner");
        // Snap into place: a transition would leave the winner trailing on screen.
        state.nodes.forEach(n => { n.racer.style.transition = "none"; });
      }
    });

    // With reduced motion, racers jump to where they are at each result.
    const still = prefersReducedMotion();
    if (!still || state.allFinished || (state.phase === PHASE.RUNNING && state.finishOrder.length > 0)) {
      renderRacers();
      renderPlaces();
    }

    for (let i = 0; i < state.participants.length && !still; i++) {
      if (state.participants[i].finished) continue;
      const nodes = state.nodes[i];
      if (nodes && !nodes.racer.classList.contains("running")) nodes.racer.classList.add("running");
      if (Math.random() < 0.1) createDust(i);
    }

    if (state.phase === PHASE.RUNNING && state.finishOrder.length > 0) finishRace();
    if (state.allFinished) completeField();
  };

  const stopRace = () => {
    timers.clearInterval(state.raceInterval);
    state.raceInterval = null;
  };

  // The last racer is home: fill in what the banner could not know yet.
  const completeField = () => {
    stopRace();
    const lastPlace = state.participants[state.finishOrder[state.finishOrder.length - 1]];
    const line = elements.winnerDisplay.querySelector(".last-place");
    if (line && lastPlace) line.textContent = `Last home: ${lastPlace.name} ${lastPlace.emoji}`;
    const copyOrder = elements.winnerDisplay.querySelector("#copyOrder");
    if (copyOrder) copyOrder.disabled = false;
  };

  // Said only when not everyone could race.
  const drawnFromText = (entryCount) =>
    entryCount > CONFIG.MAX_PARTICIPANTS ? `Drawn from ${entryCount} entries` : "";

  const finishRace = () => {
    try {
      const winner = state.participants[state.finishOrder[0]];

      const drawnFrom = drawnFromText(state.entryCount);
      const resultDisplay = document.createElement("div");
      resultDisplay.className = "race-result-display";
      resultDisplay.innerHTML = `
        <div class="result-header">🏁 ${drawnFrom || "Race results"}</div>
        <div class="winner-name">🥇 ${escapeHtml(winner.name)} ${escapeHtml(winner.emoji)}</div>
        <div class="last-place">Others still finishing…</div>
      `;

      elements.winnerDisplay.innerHTML = "";
      elements.winnerDisplay.appendChild(resultDisplay);
      const actions = document.createElement("div");
      actions.className = "mt-2 flex flex-wrap items-start justify-center gap-x-3 gap-y-2";
      actions.append(createShareControls(winner.name, state.entryCount), createOrderControls(), createRemoveControls(winner));
      elements.winnerDisplay.appendChild(actions);

      announce(`Race finished. Winner: ${winner.name}.${drawnFrom ? ` ${drawnFrom}.` : ""}`);

      addResultToHistory({
        participant: winner.name,
        color: winner.color,
        character: winner.emoji,
        entries: state.entryCount,
        timestamp: new Date().toLocaleString()
      });

      track("selection_generated", {
        entry_count: state.entryCount,
        participant_count: state.participants.length,
        speed: speedLabel(),
        names_source: state.namesSource
      });
    } catch (error) {
      console.error("Error finishing race:", error);
      track("selection_error", { error_type: "finish_failed" });
    } finally {
      // Controls must always come back, whatever went wrong above (item 6).
      setPhase(PHASE.FINISHED);
      showResult();
      timers.setTimeout(playCelebrationEffect, 500);
    }
  };

  /* ---------------- Sharing ---------------------------------------- */

  // The winner's name goes to the share sheet or clipboard only, never to analytics.
  // In the link it travels after the #, which browsers don't send to a server.
  const shareResult = async (winnerName, entryCount, status) => {
    const drawnFrom = drawnFromText(entryCount);
    const text = `${winnerName} won the race!${drawnFrom ? ` ${drawnFrom}.` : ""}`;
    const shortName = Array.from(winnerName).slice(0, CONFIG.MAX_LINK_NAME).join("");
    const report = (message) => {
      status.textContent = message;
      announce(message);
    };
    const tracked = (method) => track("share", { method, content_type: "race_result" });
    report("");

    let url = window.location.origin + window.location.pathname;
    try {
      url += `#won=${encodeURIComponent(shortName)}&of=${entryCount}`;
    } catch {
      // A name that cannot be encoded is left out of the link.
    }

    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: document.title, text, url });
        tracked("native");
        return;
      } catch (error) {
        if (error.name === "AbortError") return; // the person closed the sheet
        console.warn("Native share failed, copying instead:", error);
      }
    }

    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      report("Result copied to clipboard.");
      tracked("clipboard");
    } catch (error) {
      console.warn("Unable to copy the result:", error);
      report("Could not copy the result.");
    }
  };

  const createShareControls = (winnerName, entryCount) => {
    const controls = document.createElement("div");
    controls.className = "flex flex-col items-center gap-1";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-quiet text-xs sm:text-sm px-2 sm:px-4 py-2";
    button.textContent = "Share result";

    const status = document.createElement("p");
    status.id = "shareStatus";
    status.className = "text-sm font-medium";

    button.addEventListener("click", () => shareResult(winnerName, entryCount, status));
    controls.append(button, status);
    return controls;
  };

  // Ready once the last racer is home: the order isn't settled before then.
  const createOrderControls = () => {
    const controls = document.createElement("div");
    controls.className = "flex flex-col items-center gap-1";

    const button = document.createElement("button");
    button.type = "button";
    button.id = "copyOrder";
    button.disabled = true;
    button.className = "btn-quiet min-h-[44px] sm:min-h-[44px] text-xs sm:text-sm px-2 sm:px-4 py-2 disabled:opacity-50";
    button.textContent = "Copy finishing order";

    const status = document.createElement("p");
    status.id = "orderStatus";
    status.className = "text-sm font-medium";

    button.addEventListener("click", async () => {
      const places = state.finishOrder
        .map((lane, place) => `${place + 1}. ${state.participants[lane].name}`);
      const drawnFrom = drawnFromText(state.entryCount);
      if (drawnFrom) places.unshift(`${drawnFrom}; ${places.length} raced.`);
      const text = places.join("\n");
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = "Finishing order copied.";
        track("share", { method: "clipboard", content_type: "finishing_order" });
      } catch (error) {
        console.warn("Unable to copy the finishing order:", error.name);
        status.textContent = "Could not copy the finishing order.";
      }
      announce(status.textContent);
    });
    controls.append(button, status);
    return controls;
  };

  /* ---------------- Remove winner and race again ------------------- */

  // Drops one line only, so a duplicate of the winner's name stays in.
  const removeWinnerAndRace = (winner, button, status) => {
    const names = splitNames(elements.nameInput.value);
    // The list was edited since this race: don't remove somebody else.
    if (names[winner.entry] !== winner.name) return;

    names.splice(winner.entry, 1);
    renderNames(names.join("\n"));
    saveNames();
    const remaining = names.length;
    track("remove_winner", { participant_count: remaining });

    if (remaining < 2) {
      const message = `${winner.name} removed. Add at least 2 names to race again.`;
      button.disabled = true;
      status.textContent = message;
      announce(message);
      return;
    }

    startRace();
    // The button just pressed is gone.
    elements.startRaceBtn.focus({ preventScroll: true });
  };

  const createRemoveControls = (winner) => {
    const controls = document.createElement("div");
    controls.className = "flex flex-col items-center gap-1";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-quiet min-h-[44px] sm:min-h-[44px] text-xs sm:text-sm px-2 sm:px-4 py-2";
    button.textContent = "Remove winner and race again";

    const status = document.createElement("p");
    status.id = "removeStatus";
    status.className = "text-sm font-medium";

    button.addEventListener("click", () => removeWinnerAndRace(winner, button, status));
    controls.append(button, status);
    return controls;
  };

  const clearRaceDebris = () => {
    // Confetti too: cancelling the timers would otherwise leave it on the page.
    document.querySelectorAll(".running-dust, .race-confetti").forEach(el => el.remove());
    state.nodes.forEach(nodes => {
      if (nodes.placeLabel) {
        nodes.placeLabel.remove();
        nodes.placeLabel = null;
      }
      nodes.racer.classList.remove("running", "winner");
      nodes.racer.style.transition = "";
    });
  };

  /* ---------------- Race lifecycle --------------------------------- */

  const startRace = () => {
    if (state.phase === PHASE.COUNTDOWN || state.phase === PHASE.RUNNING) return;
    showError("");
    try {
      timers.cancelAll();
      state.raceInterval = null;

      clearRaceDebris();

      if (!elements.nameInput.value.trim()) {
        renderNames(DATA.sampleNames.join("\n"));
      }

      const names = parseNames();

      if (names.length < 2) {
        track("selection_error", { error_type: "too_few_names" });
        showError("Please enter at least 2 names to start the race.");
        return;
      }

      const joined = names.join("\n");
      state.namesSource = joined === DATA.sampleNames.join("\n") ? "demo"
        : joined === state.randomField ? "random" : "typed";

      saveNames();
      elements.sharedResult.hidden = true;
      state.finishOrder = [];
      state.participants = [];
      state.allFinished = false;

      initializeParticipants(names);
      // Sent at Start so abandoned races are counted. Never add names here.
      track("race_started", {
        entry_count: state.entryCount,
        participant_count: state.participants.length,
        speed: speedLabel(),
        names_source: state.namesSource
      });

      state.countdown = 3;
      setPhase(PHASE.COUNTDOWN);
      showTrack();
      countdownDisplay();
    } catch (error) {
      console.error("Error starting race:", error);
      track("selection_error", { error_type: "start_failed" });
      cleanupRace();
      showError("An error occurred while starting the race. Please refresh the page and try again.");
    }
  };

  const countdownDisplay = () => {
    if (state.phase !== PHASE.COUNTDOWN) return;

    // Update the countdown child element, never the overlay itself (item 12).
    const target = elements.countdownDisplay || elements.countdownOverlay;

    if (state.countdown > 0) {
      target.textContent = String(state.countdown);
      announce(`Race starting in ${state.countdown}`);
      state.countdown--;
      timers.setTimeout(countdownDisplay, CONFIG.COUNTDOWN_STEP_MS);
    } else {
      target.textContent = "GO!";
      announce("Go!");
      timers.setTimeout(beginRacing, CONFIG.COUNTDOWN_STEP_MS);
    }
  };

  const beginRacing = () => {
    if (state.phase !== PHASE.COUNTDOWN) return;
    refitTrack(); // web fonts may have loaded since the preview
    state.speedSetting = Number(elements.speedControl.value);
    setPhase(PHASE.RUNNING);
    state.raceStartedAt = performance.now();
    state.ticks = 0;
    state.raceInterval = timers.setInterval(raceTick, RACE_ENGINE.TICK_MS);
  };

  const cleanupRace = () => {
    timers.cancelAll();
    state.raceInterval = null;

    state.finishOrder = [];
    state.allFinished = false;
    state.participants.forEach(p => {
      p.finished = false;
      p.x = CONFIG.START_X;
    });

    clearRaceDebris();
    renderRacers();
    setPhase(PHASE.IDLE);
    announce("Race reset.");
  };

  /* ---------------- Celebration ------------------------------------ */

  const playCelebrationEffect = () => {
    if (prefersReducedMotion()) return;
    for (let i = 0; i < 50; i++) {
      timers.setTimeout(createConfetti, i * 50);
    }
  };

  const createConfetti = () => {
    const confetti = document.createElement("div");
    confetti.className = "race-confetti";
    const size = Math.random() * 10 + 5;
    const color = DATA.colorPalette[Math.floor(Math.random() * DATA.colorPalette.length)];

    const rect = elements.winnerDisplay.getBoundingClientRect();
    const winX = rect.left + rect.width / 2;
    const winY = rect.top + rect.height / 2;
    const startX = winX + (Math.random() * 200 - 100);
    const startY = winY - 100;

    confetti.style.cssText = `
      position: fixed; width: ${size}px; height: ${size}px;
      background-color: ${color}; border-radius: 50%; z-index: 10;
      left: ${startX}px; top: ${startY}px;
    `;

    document.body.appendChild(confetti);

    const fallDuration = 1000 + Math.random() * 3000;
    const fallDelay = Math.random() * 500;

    confetti.style.transition = `
      top ${fallDuration}ms ease-in ${fallDelay}ms,
      left ${fallDuration}ms ease-out ${fallDelay}ms,
      opacity ${fallDuration * 0.5}ms ease-in ${fallDuration * 0.5 + fallDelay}ms
    `;

    timers.setTimeout(() => {
      confetti.style.top = `${winY + 300 + Math.random() * 100}px`;
      confetti.style.left = `${startX + (Math.random() * 200 - 100)}px`;
      confetti.style.opacity = "0";
      timers.setTimeout(() => confetti.remove(), fallDuration + fallDelay);
    }, 10);
  };

  /* ---------------- History (audit items 6 & 11) -------------------- */

  const normaliseHistoryEntry = (entry) => {
    if (!entry || typeof entry !== "object") return null;
    return {
      participant: typeof entry.participant === "string" && entry.participant ? entry.participant : "Unknown Racer",
      color: safeColor(entry.color),
      character: typeof entry.character === "string" && entry.character ? entry.character : "🏃",
      entries: Number.isInteger(entry.entries) ? entry.entries : 0,
      timestamp: typeof entry.timestamp === "string" && entry.timestamp ? entry.timestamp : new Date().toLocaleString()
    };
  };

  const readStorage = (key) => {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch (error) {
      console.warn(`Unable to read "${key}" from storage:`, error);
      return null;
    }
  };

  // Returns whether the value was stored (storage can be full or blocked).
  const writeStorage = (key, value) => {
    try {
      if (!window.localStorage) return false;
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      console.warn(`Unable to write "${key}" to storage:`, error);
      return false;
    }
  };

  const removeStorage = (key) => {
    try {
      if (window.localStorage) window.localStorage.removeItem(key);
    } catch (error) {
      console.warn(`Unable to remove "${key}" from storage:`, error);
    }
  };

  const parseHistory = (raw) => {
    if (!raw) return [];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.error("Error parsing saved results:", error);
      return [];
    }

    // Tolerate both the legacy bare array and the versioned envelope.
    const entries = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === "object" && Array.isArray(parsed.entries) ? parsed.entries : []);

    return entries
      .map(normaliseHistoryEntry)
      .filter(entry => entry !== null)
      .slice(-CONFIG.HISTORY_LIMIT);
  };

  const persistHistory = () => {
    writeStorage("raceResults", JSON.stringify({
      version: CONFIG.HISTORY_VERSION,
      entries: state.history
    }));
  };

  // Renders either the result list or exactly one empty state (item 11).
  const renderHistory = () => {
    if (!elements.resultsContainer) return;

    elements.resultsContainer.innerHTML = "";

    if (state.history.length === 0) {
      const empty = document.createElement("div");
      empty.className = "text-center text-secondary-600 py-8";
      empty.innerHTML = `
        <div class="text-4xl mb-3 opacity-50">🏆</div>
        <p class="text-sm">No races completed yet. Start your first race!</p>
      `;
      elements.resultsContainer.appendChild(empty);
      return;
    }

    // Newest first.
    for (let i = state.history.length - 1; i >= 0; i--) {
      const entry = state.history[i];
      const resultElement = document.createElement("div");
      resultElement.className = "result-item visible";
      resultElement.innerHTML = `
        <div class="result-color" style="background-color: ${escapeHtml(safeColor(entry.color))}">${escapeHtml(entry.character)}</div>
        <div class="result-info">
          <div class="result-winner">🏆 ${escapeHtml(entry.participant)}</div>
          <div class="result-time">${escapeHtml([entry.timestamp, drawnFromText(entry.entries)].filter(Boolean).join(" · "))}</div>
        </div>
      `;
      elements.resultsContainer.appendChild(resultElement);
    }
  };

  const addResultToHistory = (entry) => {
    const normalised = normaliseHistoryEntry(entry);
    if (!normalised) return;

    state.history.push(normalised);
    if (state.history.length > CONFIG.HISTORY_LIMIT) {
      state.history = state.history.slice(-CONFIG.HISTORY_LIMIT);
    }

    renderHistory();
    persistHistory();
  };

  const loadSavedNames = () => {
    const savedNames = readStorage("raceNames");
    if (savedNames) renderNames(savedNames);
    else renderNames("");
  };

  const loadRaceHistory = () => {
    state.history = parseHistory(readStorage("raceResults"));
    renderHistory();
  };

  const saveNames = () => writeStorage("raceNames", elements.nameInput.value);

  const clearHistory = () => {
    if (confirm("Are you sure you want to clear all race history?")) {
      state.history = [];
      removeStorage("raceResults");
      renderHistory();
      track("clear_history");
    }
  };

  /* ---------------- Saved lists ------------------------------------ */

  const readLists = () => {
    try {
      const parsed = JSON.parse(readStorage("raceLists"));
      return parsed.lists
        .filter(list => list && typeof list.name === "string" && list.name && typeof list.names === "string")
        .slice(0, CONFIG.MAX_LISTS);
    } catch {
      return []; // nothing saved yet, or not something we wrote
    }
  };

  const writeLists = (lists) => writeStorage("raceLists", JSON.stringify({ version: 1, lists }));

  const reportList = (message) => {
    elements.listStatus.textContent = message;
    announce(message);
  };

  const STORAGE_FAILED = "storage is full or blocked in this browser.";

  const createListButton = (text, label, onClick) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-quiet min-w-[44px] min-h-[44px] sm:min-h-[44px] text-sm px-3 py-2";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", onClick);
    return button;
  };

  const renderLists = () => {
    elements.savedLists.innerHTML = "";
    readLists().forEach((list) => {
      const item = document.createElement("li");
      item.className = "flex items-center gap-2";
      const title = document.createElement("span");
      title.className = "min-w-0 flex-1 truncate text-sm font-medium text-secondary-800";
      title.textContent = list.name;
      item.append(
        title,
        createListButton("Load", `Load list ${list.name}`, () => loadList(list)),
        createListButton("Delete", `Delete list ${list.name}`, () => deleteList(list.name))
      );
      elements.savedLists.appendChild(item);
    });
  };

  const saveList = () => {
    const name = elements.listName.value.trim().slice(0, CONFIG.MAX_LIST_NAME);
    const names = splitNames(elements.nameInput.value).join("\n");
    if (!names) return reportList("Add some names first.");
    if (!name) return reportList("Give the list a name first.");
    if (names.length > CONFIG.MAX_LIST_CHARS) return reportList(`That list is too long to save (${CONFIG.MAX_LIST_CHARS} characters at most).`);

    const lists = readLists();
    const existing = lists.findIndex(list => list.name === name);
    if (existing === -1 && lists.length >= CONFIG.MAX_LISTS) {
      return reportList(`You can save up to ${CONFIG.MAX_LISTS} lists. Delete one first.`);
    }
    if (existing === -1) lists.push({ name, names });
    else lists[existing] = { name, names };

    if (!writeLists(lists)) return reportList(`Could not save: ${STORAGE_FAILED}`);
    elements.listName.value = "";
    renderLists();
    reportList(existing === -1 ? `Saved "${name}".` : `Updated "${name}".`);
    track("save_list", { list_count: lists.length });
  };

  const loadList = (list) => {
    renderNames(list.names);
    saveNames();
    previewFromControls();
    reportList(`Loaded "${list.name}".`);
    track("load_list");
  };

  const deleteList = (name) => {
    if (!confirm(`Delete the saved list "${name}"?`)) return;
    if (!writeLists(readLists().filter(list => list.name !== name))) {
      return reportList(`Could not delete: ${STORAGE_FAILED}`);
    }
    renderLists();
    reportList(`Deleted "${name}".`);
    elements.listName.focus(); // the pressed button no longer exists
  };

  /* ---------------- Links that carry the names --------------------- */

  // Names travel in the URL fragment, which browsers never send to a server,
  // and go to the clipboard only, never to analytics.
  const reportLink = (message) => {
    elements.linkStatus.textContent = message;
    announce(message);
  };

  const linkNames = (text) => {
    const all = splitNames(text);
    const names = all
      .slice(0, CONFIG.MAX_PARTICIPANTS)
      .map(name => Array.from(name).slice(0, CONFIG.MAX_LINK_NAME).join(""));
    const trimmed = names.length < all.length || names.some((name, i) => name !== all[i]);
    return { names, trimmed, total: all.length };
  };

  const copyNamesLink = async () => {
    reportLink("");
    const { names, trimmed, total } = linkNames(elements.nameInput.value);
    if (names.length === 0) return reportLink("Add some names first.");

    try {
      const encoded = encodeURIComponent(names.join("\n"));
      if (encoded.length > CONFIG.MAX_LINK_CHARS) return reportLink("These names are too long to fit in a link.");
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#names=${encoded}`);
    } catch (error) {
      console.warn("Unable to copy the link:", error.name);
      return reportLink("Could not copy the link.");
    }

    reportLink(trimmed
      ? `Link copied. It holds ${names.length < total ? `the first ${names.length} of your ${total} names` : "your names"}, up to ${CONFIG.MAX_LINK_NAME} characters each.`
      : "Link copied.");
    track("share", { method: "clipboard", content_type: "name_list" });
  };

  // The head script in index.html has already removed the fragment. The names
  // are not saved until the visitor edits or races them.
  const applySharedNames = () => {
    const raw = window.__sharedNames;
    delete window.__sharedNames;
    if (raw === undefined) return;
    if (raw.length > CONFIG.MAX_LINK_CHARS) return reportLink("That link is too long, so no names were loaded.");

    let names;
    try {
      ({ names } = linkNames(decodeURIComponent(raw)));
    } catch {
      return reportLink("That link could not be read, so no names were loaded.");
    }
    if (names.length === 0) return;

    if (state.phase !== PHASE.IDLE) cleanupRace();
    renderNames(names.join("\n"));
    renderPreview();
    reportLink(`Loaded ${names.length} ${names.length === 1 ? "name" : "names"} from a link.`);
  };

  // What a shared link claims, shown as plain text and labelled unverified.
  const applySharedResult = () => {
    const raw = window.__sharedResult;
    delete window.__sharedResult;
    if (raw === undefined || raw.length > CONFIG.MAX_LINK_CHARS) return;

    const match = /^([^&]+)&of=([1-9][0-9]{0,5})$/.exec(raw);
    if (!match) return;
    let name;
    try {
      name = Array.from(decodeURIComponent(match[1])).slice(0, CONFIG.MAX_LINK_NAME).join("").trim();
    } catch {
      return;
    }
    const entries = Number(match[2]);
    if (!name || entries < 2) return;

    elements.sharedResultText.textContent = `A shared link says ${name} won, drawn from ${entries} entries.`;
    elements.sharedResult.hidden = false;
  };

  /* ---------------- Pre-race preview ------------------------------- */

  // The track always shows something: the field lined up at the start as
  // names are typed, or a hint when the list is empty.
  const renderPreview = () => {
    if (state.phase !== PHASE.IDLE) return;
    stopRace(); // the last race's stragglers give way to the new field

    let names = [];
    try {
      names = parseNames();
    } catch {
      names = [];
    }
    // Until Start draws the field, line up the first names.
    if (names.length > CONFIG.MAX_PARTICIPANTS) names = names.slice(0, CONFIG.MAX_PARTICIPANTS);

    if (names.length === 0) {
      state.participants = [];
      state.nodes = [];
      elements.raceLanes.innerHTML = "";
      elements.raceTrackContainer.style.height = "240px";
      const hint = document.createElement("div");
      hint.className = "track-empty-state";
      hint.innerHTML = `
        <div class="text-4xl">🏁</div>
        <p>Add participant names — one per line — and your racers line up here.</p>
      `;
      elements.raceLanes.appendChild(hint);
      return;
    }

    initializeParticipants(names);
  };

  // Edits after a finished race start a fresh setup: hide the old result,
  // then preview the new field.
  const previewFromControls = () => {
    if (state.phase === PHASE.FINISHED) setPhase(PHASE.IDLE);
    renderPreview();
  };

  const loadDemoNames = () => {
    renderNames(DATA.sampleNames.join("\n"));
    saveNames();
    previewFromControls();
    track("load_demo_names");
  };

  const fillRandomField = () => {
    const requested = Math.round(Number(elements.fieldSize.value)) || 8;
    const size = Math.min(Math.max(requested, 2), CONFIG.MAX_PARTICIPANTS);
    elements.fieldSize.value = String(size);

    const ends = shuffle(DATA.nameEnds);
    state.randomField = shuffle(DATA.nameStarts)
      .slice(0, size)
      .map((start, index) => `${start} ${ends[index]}`)
      .join("\n");

    renderNames(state.randomField);
    saveNames();
    previewFromControls();
    track("random_field", { participant_count: size });
  };

  // Event listeners
  if (elements.fillFieldBtn) elements.fillFieldBtn.addEventListener("click", fillRandomField);

  elements.startRaceBtn.addEventListener("click", startRace);

  let nameInputTimer = null;
  elements.nameInput.addEventListener("input", () => {
    showError("");
    renderLimitNotice();
    timers.clearTimeout(nameInputTimer);
    nameInputTimer = timers.setTimeout(() => {
      saveNames();
      previewFromControls();
    }, 400);
  });

  const clearHistoryBtn = document.getElementById("clearHistory");
  if (clearHistoryBtn) clearHistoryBtn.addEventListener("click", clearHistory);

  const loadDemoBtn = document.getElementById("loadDemo");
  if (loadDemoBtn) loadDemoBtn.addEventListener("click", loadDemoNames);

  const clearNamesBtn = document.getElementById("clearNames");
  if (clearNamesBtn) clearNamesBtn.addEventListener("click", () => {
    renderNames("");
    saveNames();
    previewFromControls();
    track("clear_names");
  });

  const newRaceBtn = document.getElementById("newRace");
  if (newRaceBtn) newRaceBtn.addEventListener("click", () => {
    cleanupRace();
    renderPreview();
    track("new_race");
  });

  window.addEventListener("error", (e) => {
    console.error("Runtime error:", e.message);
    if (state.phase === PHASE.COUNTDOWN || state.phase === PHASE.RUNNING) {
      track("selection_error", { error_type: "runtime_error" });
      cleanupRace();
      showError("An error occurred. Please refresh the page to start a new race.");
    }
  });

  window.addEventListener("resize", () => {
    if (state.participants.length === 0) return;

    const laneHeight = calculateLaneHeight(state.participants.length);
    state.nodes.forEach((nodes) => {
      nodes.lane.style.height = `${laneHeight}px`;
    });
    refitTrack();
  });

  elements.saveListBtn.addEventListener("click", saveList);
  elements.listName.addEventListener("keydown", (event) => {
    if (event.key === "Enter") saveList();
  });

  elements.copyLinkBtn.addEventListener("click", copyNamesLink);
  window.addEventListener("sharednames", applySharedNames);
  window.addEventListener("sharedresult", applySharedResult);

  // Initialize
  renderLists();
  loadSavedNames();
  loadRaceHistory();
  initSpeedControl();
  renderPhase();
  renderPreview();
  applySharedNames();
  applySharedResult();

  // Exposed for automated testing of the race lifecycle.
  window.__race = { state, PHASE, advanceRace, RACE_ENGINE, randomInt, drawField };
});
