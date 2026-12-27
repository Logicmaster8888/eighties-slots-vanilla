function setElState(id, { disabled, text } = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof disabled === "boolean") el.disabled = disabled;
  if (typeof text === "string") el.textContent = text;
}

const CELL_H = 64;
const ROWS_VISIBLE = 3;
const STRIP_LEN = 32;
const STOP_IDX = STRIP_LEN - 1;
const DEFAULT_BANKROLL = 1000;
const MIN_BET = 5;
const STORAGE_KEY = "eighties_slots_session_v1";

const SYMBOLS = [
  { id: "WILD",    label: "WILD",    glyph: "WILD", payout3: 35, weight: 3 },
  { id: "EIGHT",   label: "888",     glyph: "888",  payout3: 88, weight: 2 },
  { id: "DIAMOND", label: "DIAMOND", glyph: "◆",    payout3: 25, weight: 5 },
  { id: "BAR",     label: "BAR",     glyph: "BAR",  payout3: 15, weight: 8 },
  { id: "BELL",    label: "BELL",    glyph: "🔔",   payout3: 10, weight: 11 },
  { id: "CHERRY",  label: "CHERRY",  glyph: "🍒",   payout3: 6,  weight: 16 },
  { id: "LEMON",   label: "LEMON",   glyph: "🍋",   payout3: 4,  weight: 18 },
];
const TOTAL_WEIGHT = SYMBOLS.reduce((acc, s) => acc + s.weight, 0);

function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const nextSeed = () => (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

const audio = {
  ctx: null,
  muted: false,
  ensure() {
    if (this.muted) return null;
    this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  },
  tone(type, f0, f1, dur, peak, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  },
  tick() { this.tone("square", 640 + Math.random() * 120, null, 0.018, 0.02); },
  stop(i) { this.tone("triangle", 180 - i * 20, 60, 0.1, 0.12); },
  win(big) {
    (big ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99])
      .forEach((f, i) => this.tone("sawtooth", f, null, 0.2, 0.04, i * 0.07));
  },
};

const $ = (id) => document.getElementById(id);
const reelEls = [0, 1, 2].map((i) => $(`reel-${i}`));

const state = {
  phase: "IDLE",
  handle: null,
  seed: nextSeed(),
  bankroll: DEFAULT_BANKROLL,
  bet: 0,
  lastBet: 0,
  bonusSpins: 0,
  activeMult: 1,
  totalWagered: 0,
  totalReturned: 0,
  spinsCount: 0,
  streak: 0,
  maxWin: 0,
  turbo: false,
  lastRow: [SYMBOLS[6], SYMBOLS[1], SYMBOLS[6]],
  history: [],
};

let rng = createRng(state.seed);
const pickWeighted = () => {
  let r = rng() * TOTAL_WEIGHT;
  for (const s of SYMBOLS) { r -= s.weight; if (r <= 0) return s; }
  return SYMBOLS[SYMBOLS.length - 1];
};
const buildStrip = (sym) => {
  const s = Array.from({ length: STRIP_LEN }, pickWeighted);
  s[STOP_IDX] = sym;
  return s;
};
const renderStrip = (el, s) => {
  if (!el) return;
  el.innerHTML = s.map((x) => `<div class="cell" data-id="${x.id}">${x.glyph}</div>`).join("");
};
const nudgeCost = (bet) => Math.max(MIN_BET, Math.round((bet || MIN_BET) * 0.2));

function saveSession() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      handle: state.handle,
      bankroll: state.bankroll,
      bet: state.bet,
      lastBet: state.lastBet,
      bonusSpins: state.bonusSpins,
      totalWagered: state.totalWagered,
      totalReturned: state.totalReturned,
      spinsCount: state.spinsCount,
      streak: state.streak,
      maxWin: state.maxWin,
      history: state.history.slice(0, 25),
      lastRow: state.lastRow.map((s) => s.id),
    }));
  } catch (_) {}
}

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (typeof d.handle === "string" || d.handle === null) state.handle = d.handle;
    if (typeof d.bankroll === "number") state.bankroll = Math.max(0, d.bankroll);
    if (typeof d.bet === "number") state.bet = d.bet >= MIN_BET ? Math.min(d.bet, state.bankroll) : 0;
    if (typeof d.lastBet === "number") state.lastBet = Math.max(0, d.lastBet);
    if (typeof d.bonusSpins === "number") state.bonusSpins = Math.max(0, d.bonusSpins);
    if (typeof d.totalWagered === "number") state.totalWagered = Math.max(0, d.totalWagered);
    if (typeof d.totalReturned === "number") state.totalReturned = Math.max(0, d.totalReturned);
    if (typeof d.spinsCount === "number") state.spinsCount = Math.max(0, d.spinsCount);
    if (typeof d.streak === "number") state.streak = d.streak;
    if (typeof d.maxWin === "number") state.maxWin = Math.max(0, d.maxWin);
    if (Array.isArray(d.history)) state.history = d.history.slice(0, 25);
    if (Array.isArray(d.lastRow) && d.lastRow.length === 3) {
      state.lastRow = d.lastRow.map((id) => SYMBOLS.find((s) => s.id === id) || SYMBOLS[6]);
    }
  } catch (_) {}
}

function evaluateRow(row, bet) {
  const nonWilds = row.filter((s) => s.id !== "WILD");
  if (nonWilds.length === 0) return { win: bet * 35, label: "3x WILD" };
  const id = nonWilds[0].id;
  if (nonWilds.every((s) => s.id === id)) {
    const sym = SYMBOLS.find((s) => s.id === id);
    return { win: bet * sym.payout3, label: `3x ${sym.label}` };
  }
  if (row[0].id === "CHERRY" && row[1].id === "CHERRY") return { win: Math.round(bet * 2), label: "2x CHERRY" };
  return { win: 0, label: null };
}

function buildMatrix3x3(rowOrReels) {
  const base = Array.isArray(rowOrReels) ? rowOrReels : state.lastRow;
  return [0, 1, 2].map((col) => {
    const sym = base[col] || SYMBOLS[6];
    const id = typeof sym === "string" ? sym : sym.id;
    const idx = Math.max(0, SYMBOLS.findIndex((s) => s.id === id));
    const prev = SYMBOLS[(idx - 1 + SYMBOLS.length) % SYMBOLS.length].id;
    const next = SYMBOLS[(idx + 1) % SYMBOLS.length].id;
    return [prev, id, next];
  });
}

function evaluatePatterns(reelMatrix, betPerRow, activeMult = 1) {
  let totalPayout = 0;
  const hits = [];
  const paytable = Object.fromEntries(SYMBOLS.map((s) => [s.id, s.payout3]));
  const scoreLine = (label, cells) => {
    if (!Array.isArray(cells) || cells.length < 3) return;
    const line = cells.slice(0, 3);
    const wilds = line.filter((s) => s === "WILD").length;
    const nonWilds = line.filter((s) => s !== "WILD");
    const target = nonWilds[0] || "WILD";
    if (line.every((s) => s === target || s === "WILD")) {
      const payout = betPerRow * (paytable[target] ?? 4) * activeMult;
      totalPayout += payout;
      hits.push({ label, tier: "3x", payout });
      return;
    }
    const counts = new Map();
    for (const sym of nonWilds) counts.set(sym, (counts.get(sym) || 0) + 1);
    let bestSym = null, bestCount = 0;
    for (const [sym, cnt] of counts.entries()) {
      if (cnt + wilds >= 2 && cnt > bestCount) { bestSym = sym; bestCount = cnt; }
    }
    if (bestSym || wilds === 2) {
      const sym = bestSym || "WILD";
      const payout = Math.round(betPerRow * (paytable[sym] ?? 4) * activeMult * 0.5);
      if (payout > 0) {
        totalPayout += payout;
        hits.push({ label, tier: "2x_HALF", payout });
      }
    }
  };
  for (let r = 0; r < 3; r++) scoreLine(`ROW_${r + 1}`, [0, 1, 2].map((c) => reelMatrix[c][r]));
  scoreLine("DIAG_TL_BR", [reelMatrix[0][0], reelMatrix[1][1], reelMatrix[2][2]]);
  scoreLine("DIAG_BL_TR", [reelMatrix[0][2], reelMatrix[1][1], reelMatrix[2][0]]);
  for (let c = 0; c < 3; c++) scoreLine(`REEL_${c + 1}_STACK`, reelMatrix[c]);
  return { totalPayout, hits };
}

function renderLedger() {
  const list = $("history-list");
  if (!list) return;
  list.innerHTML = state.history.length
    ? state.history.map((h) => `<li><span>${h.summary}</span><strong>${h.delta}</strong></li>`).join("")
    : "<li><span>No spins recorded in memory</span><strong>—</strong></li>";
}

function syncUI() {
  const busy = state.phase === "SLIDING" || state.phase === "EVALUATING";
  const inBonus = state.bonusSpins > 0;
  const cost = nudgeCost(state.lastBet);

  if (state.bet > state.bankroll) {
    state.bet = state.bankroll >= MIN_BET ? state.bankroll : 0;
  }

  setElState("session-btn", { text: state.handle ? `Session: ${state.handle}` : "Guest" });
  setElState("bankroll", { text: `$${state.bankroll}` });
  setElState("bet", { text: `$${state.bet}` });
  setElState("bonus-left", { text: String(state.bonusSpins) });
  setElState("max-win", { text: `$${state.maxWin}` });
  setElState("rtp", {
    text: `${state.totalWagered > 0 ? ((state.totalReturned / state.totalWagered) * 100).toFixed(1) : "0.0"}%`,
  });
  setElState("telemetry-line", {
    text: `Spins: ${state.spinsCount} · Streak: ${state.streak > 0 ? `+${state.streak}W` : state.streak < 0 ? `${state.streak}L` : "0"}`,
  });
  setElState("state-badge", { text: `STATE: ${state.phase}` });
  setElState("seed-display", { text: String(state.seed) });
  setElState("reset-btn", { disabled: busy });
  setElState("nudge-btn", { disabled: busy || state.phase !== "IDLE" || state.bankroll < cost, text: `Nudge R3 ($${cost})` });
  setElState("bet-max", { disabled: busy || inBonus || state.bankroll < MIN_BET });
  setElState("bet-clear", { disabled: busy || inBonus || state.bet === 0 });
  setElState("spin-btn", {
    disabled: busy || (!inBonus && (state.bet < MIN_BET || state.bankroll < state.bet)),
    text: inBonus ? `BONUS (${state.bonusSpins})` : "SPIN",
  });

  document.querySelectorAll(".bet-preset").forEach((btn) => {
    const val = Number(btn.dataset.bet);
    btn.classList.toggle("active", state.bet === val);
    btn.disabled = busy || inBonus || state.bankroll < MIN_BET || state.bet + val > state.bankroll && state.bet !== 0;
  });

  const turboBtn = $("turbo-btn");
  if (turboBtn) {
    turboBtn.setAttribute("aria-pressed", String(state.turbo));
    turboBtn.textContent = `Turbo: ${state.turbo ? "On" : "Off"}`;
  }
  const muteBtn = $("mute-btn");
  if (muteBtn) {
    muteBtn.setAttribute("aria-pressed", String(audio.muted));
    muteBtn.textContent = `Audio: ${audio.muted ? "Off" : "On"}`;
  }
  renderLedger();
}

function selectBet(targetBet, stackMode = true) {
  if (state.phase === "SLIDING" || state.phase === "EVALUATING" || state.bonusSpins > 0) return;
  if (state.bankroll < MIN_BET) return;
  const amount = Number(targetBet) || 0;
  const raw = stackMode ? state.bet + amount : amount;
  state.bet = raw < MIN_BET ? 0 : Math.min(raw, state.bankroll);
  saveSession();
  syncUI();
}

function releaseSpinLock() {
  state.phase = "IDLE";
  saveSession();
  syncUI();
}

function resolveRow(row, wager = 0, isNudge = false) {
  try {
    state.phase = "EVALUATING";
    syncUI();

    const rowEval = evaluateRow(row, wager);
    const patternEval = evaluatePatterns(buildMatrix3x3(row), Math.max(1, Math.round(wager / 3)), state.activeMult);
    const win = rowEval.win > 0 ? rowEval.win : patternEval.totalPayout;
    const label = rowEval.label || (patternEval.hits[0]?.label ?? "Pattern");

    state.totalReturned += win;
    state.bankroll += win;
    state.spinsCount += 1;
    state.maxWin = Math.max(state.maxWin, win);

    if (win > 0) {
      state.streak = state.streak > 0 ? state.streak + 1 : 1;
      setElState("status", { text: `${isNudge ? "NUDGE " : ""}${label} — WON $${win}!` });
      audio.win(win >= wager * 10);
      state.history.unshift({
        summary: `${isNudge ? "Nudge " : ""}${label}`,
        delta: `+$${win - wager}`,
      });
    } else {
      state.streak = state.streak < 0 ? state.streak - 1 : -1;
      setElState("status", { text: `No hit — spin again (min $${MIN_BET}).` });
      state.history.unshift({
        summary: `${isNudge ? "Nudge " : "Spin "}$${wager}`,
        delta: `-$${wager}`,
      });
    }
    state.history = state.history.slice(0, 25);
  } finally {
    releaseSpinLock();
  }
}

function spin() {
  if (state.phase === "SLIDING" || state.phase === "EVALUATING") return;
  const inBonus = state.bonusSpins > 0;
  const wager = inBonus ? 0 : state.bet;
  if (!inBonus && (wager < MIN_BET || state.bankroll < wager)) return;

  state.phase = "SLIDING";
  if (inBonus) {
    state.bonusSpins -= 1;
  } else {
    state.lastBet = wager;
    state.bankroll -= wager;
    state.totalWagered += wager;
  }
  saveSession();
  syncUI();
  setElState("status", { text: "Sliding pay row..." });

  const row = [pickWeighted(), pickWeighted(), pickWeighted()];
  state.lastRow = row;
  const mult = state.turbo ? 0.45 : 1;
  const durations = [950 * mult, 1350 * mult, 1750 * mult];
  const stopOffset = -(STOP_IDX - 1) * CELL_H;
  let done = 0;

  reelEls.forEach((el, idx) => {
    if (!el) return;
    renderStrip(el, buildStrip(row[idx]));
    el.classList.add("sliding");
    const start = performance.now();
    let lastCell = -1;
    const step = (now) => {
      const t = Math.min(1, (now - start) / durations[idx]);
      const y = stopOffset * easeOutCubic(t);
      el.style.transform = `translate3d(0, ${y}px, 0)`;
      const cell = Math.floor(Math.abs(y) / CELL_H);
      if (cell !== lastCell) { lastCell = cell; audio.tick(); }
      if (t < 1) return requestAnimationFrame(step);
      el.classList.remove("sliding");
      audio.stop(idx);
      if (++done === 3) resolveRow(row, wager, false);
    };
    requestAnimationFrame(step);
  });
}

// Boot
loadSession();
const paytableRows = $("paytable-rows");
if (paytableRows) {
  paytableRows.innerHTML = SYMBOLS
    .map((s) => `<tr><td>${s.glyph} ${s.label}</td><td>${s.payout3}x</td><td>${((s.weight / TOTAL_WEIGHT) * 100).toFixed(1)}%</td></tr>`)
    .join("");
}
const stopOffset = -(STOP_IDX - 1) * CELL_H;
reelEls.forEach((el, i) => {
  if (!el) return;
  renderStrip(el, buildStrip(state.lastRow[i]));
  el.style.transform = `translate3d(0, ${stopOffset}px, 0)`;
});
syncUI();

// Controls
document.querySelectorAll(".bet-preset").forEach((btn) => {
  btn.addEventListener("click", () => selectBet(Number(btn.dataset.bet), true));
});
$("bet-max")?.addEventListener("click", () => selectBet(state.bankroll, false));
$("bet-clear")?.addEventListener("click", () => selectBet(0, false));
$("spin-btn")?.addEventListener("click", spin);

$("nudge-btn")?.addEventListener("click", () => {
  if (state.phase !== "IDLE") return;
  const cost = nudgeCost(state.lastBet);
  if (state.bankroll < cost) return;
  state.bankroll -= cost;
  state.totalWagered += cost;
  state.lastRow[2] = SYMBOLS[(SYMBOLS.findIndex((s) => s.id === state.lastRow[2].id) + 1) % SYMBOLS.length];
  renderStrip(reelEls[2], buildStrip(state.lastRow[2]));
  if (reelEls[2]) reelEls[2].style.transform = `translate3d(0, ${stopOffset}px, 0)`;
  resolveRow(state.lastRow, cost, true);
});

$("turbo-btn")?.addEventListener("click", () => { state.turbo = !state.turbo; syncUI(); });
$("mute-btn")?.addEventListener("click", () => { audio.muted = !audio.muted; syncUI(); });
$("reset-btn")?.addEventListener("click", () => {
  try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  Object.assign(state, {
    phase: "IDLE",
    bankroll: DEFAULT_BANKROLL,
    bet: 0,
    lastBet: 0,
    bonusSpins: 0,
    totalWagered: 0,
    totalReturned: 0,
    spinsCount: 0,
    streak: 0,
    maxWin: 0,
    history: [],
  });
  setElState("status", { text: "Memory session reset to $1000. Select a bet ($5 min)." });
  syncUI();
});

const sessionModal = $("session-modal");
$("session-btn")?.addEventListener("click", () => {
  if (!sessionModal) return;
  const input = $("handle-input");
  if (input) input.value = state.handle || "";
  sessionModal.showModal();
});
$("close-session")?.addEventListener("click", () => sessionModal?.close());
$("session-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("handle-input");
  state.handle = input?.value.trim() || null;
  sessionModal?.close();
  saveSession();
  syncUI();
});
$("clear-handle-btn")?.addEventListener("click", () => {
  state.handle = null;
  const input = $("handle-input");
  if (input) input.value = "";
  sessionModal?.close();
  saveSession();
  syncUI();
});

const rootsModal = $("roots-modal");
$("roots-btn")?.addEventListener("click", () => rootsModal?.showModal());
$("close-roots")?.addEventListener("click", () => rootsModal?.close());
rootsModal?.addEventListener("click", (e) => { if (e.target === rootsModal) rootsModal.close(); });
$("reseed-btn")?.addEventListener("click", () => {
  state.seed = nextSeed();
  rng = createRng(state.seed);
  setElState("status", { text: `Rotated PRNG seed to ${state.seed}.` });
  syncUI();
});

let worker = null;
$("run-sim-btn")?.addEventListener("click", () => {
  if (worker) worker.terminate();
  worker = new Worker("sim.worker.js");
  setElState("run-sim-btn", { disabled: true });
  setElState("sim-output", { text: "Running 100,000 seeded spins..." });
  worker.onmessage = ({ data }) => {
    setElState("sim-output", { text: `100k spins · RTP ${data.rtp}% · Hit rate ${data.hitRate}% · Max win $${data.maxWin}` });
    setElState("run-sim-btn", { disabled: false });
  };
  worker.postMessage({ seed: state.seed, spins: 100000, bet: Math.max(MIN_BET, state.bet || MIN_BET) });
});

window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !rootsModal?.open && !sessionModal?.open) {
    e.preventDefault();
    spin();
  }
});
