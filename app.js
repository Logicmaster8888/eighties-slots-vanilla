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

const SYMBOLS = [
  { id: 'WILD',    label: 'WILD',    glyph: 'WILD', payout3: 35, weight: 3 },
  { id: 'EIGHT',   label: '888',     glyph: '888',  payout3: 88, weight: 2 },
  { id: 'DIAMOND', label: 'DIAMOND', glyph: '◆',    payout3: 25, weight: 5 },
  { id: 'BAR',     label: 'BAR',     glyph: 'BAR',  payout3: 15, weight: 8 },
  { id: 'BELL',    label: 'BELL',    glyph: '🔔',   payout3: 10, weight: 11 },
  { id: 'CHERRY',  label: 'CHERRY',  glyph: '🍒',   payout3: 6,  weight: 16 },
  { id: 'LEMON',   label: 'LEMON',   glyph: '🍋',   payout3: 4,  weight: 18 },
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
    if (this.ctx.state === 'suspended') this.ctx.resume();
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
  tick() { this.tone('square', 640 + Math.random() * 120, null, 0.018, 0.02); },
  stop(i) { this.tone('triangle', 180 - i * 20, 60, 0.1, 0.12); },
  win(big) { (big ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99]).forEach((f, i) => this.tone('sawtooth', f, null, 0.2, 0.04, i * 0.07)); },
};

const $ = (id) => document.getElementById(id) || { classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, style: {} };
const reelEls = [0, 1, 2].map((i) => $(`reel-${i}`));
const state = {
  phase: 'IDLE', handle: null, seed: nextSeed(), bankroll: DEFAULT_BANKROLL,  bet: 25,
  totalWagered: 0, totalReturned: 0, spinsCount: 0, streak: 0, maxWin: 0,
  turbo: false, lastRow: [SYMBOLS[6], SYMBOLS[1], SYMBOLS[6]], lastBet: 25, history: [],
};
let rng = createRng(state.seed);
const pickWeighted = () => {
  let r = rng() * TOTAL_WEIGHT;
  for (const s of SYMBOLS) { r -= s.weight; if (r <= 0) return s; }
  return SYMBOLS[SYMBOLS.length - 1];
};
const buildStrip = (sym) => { const s = Array.from({ length: STRIP_LEN }, pickWeighted); s[STOP_IDX] = sym; return s; };
const renderStrip = (el, s) => { el.innerHTML = s.map((x) => `<div class="cell" data-id="${x.id}">${x.glyph}</div>`).join(''); };
const nudgeCost = (bet) => Math.max(5, Math.round(bet * 0.2));

function evaluateRow(row, bet) {
  const nonWilds = row.filter((s) => s.id !== 'WILD');
  if (nonWilds.length === 0) return { win: bet * 35, label: '3x WILD' };
  const id = nonWilds[0].id;
  if (nonWilds.every((s) => s.id === id)) {
    const sym = SYMBOLS.find((s) => s.id === id);
    return { win: bet * sym.payout3, label: `3x ${sym.label}` };
  }
  if (row[0].id === 'CHERRY' && row[1].id === 'CHERRY') return { win: bet * 2, label: '2x CHERRY' };
  return { win: 0, label: null };
}

function renderLedger() {
  $('history-list').innerHTML = state.history.length
    ? state.history.map((h) => `<li><span>${h.summary}</span><strong>${h.delta}</strong></li>`).join('')
    : '<li><span>No spins recorded in memory</span><strong>—</strong></li>';
}

function syncUI() {
  const busy = state.phase === 'SLIDING' || state.phase === 'EVALUATING';
  const cost = nudgeCost(state.lastBet);
  const _avail = state.bankroll + (state.reservedBet || 0); if (_avail > 0 && state.bet > _avail) state.bet = Math.max(25, Math.floor(state.bankroll / 25) * 25 || 25);
  $('session-btn').textContent = state.handle ? `Session: ${state.handle}` : 'Guest';
  $('bankroll').textContent = `$${state.bankroll}`;
  $('bet').textContent = `$${state.bet}`;
  $('max-win').textContent = `$${state.maxWin}`;
  $('rtp').textContent = `${state.totalWagered > 0 ? ((state.totalReturned / state.totalWagered) * 100).toFixed(1) : '0.0'}%`;
  $('telemetry-line').textContent = `Spins: ${state.spinsCount} · Streak: ${state.streak > 0 ? `+${state.streak}W` : state.streak < 0 ? `${state.streak}L` : '0'}`;
  $('state-badge').textContent = `STATE: ${state.phase}`;
  $('seed-display').textContent = String(state.seed);
  $('reset-btn').disabled = busy;
  { const _n = document.getElementById("nudge-btn"); if (_n) _n.disabled = state.phase !== "IDLE" || state.bankroll < cost; }
  { const _n = document.getElementById("nudge-btn"); if (_n) _n.textContent = `Nudge R3 ($${cost})`; }
  $('spin-btn').disabled = busy || state.bankroll < state.bet;
  $("spin-btn").textContent = "SPIN";
  $('turbo-btn').setAttribute('aria-pressed', String(state.turbo));
  $('turbo-btn').textContent = `Turbo: ${state.turbo ? 'On' : 'Off'}`;
  $('mute-btn').setAttribute('aria-pressed', String(audio.muted));
  $('mute-btn').textContent = `Audio: ${audio.muted ? 'Off' : 'On'}`;
}

$('paytable-rows').innerHTML = SYMBOLS.map((s) => `<tr><td>${s.glyph} ${s.label}</td><td>${s.payout3}x</td><td>${((s.weight / TOTAL_WEIGHT) * 100).toFixed(1)}%</td></tr>`).join('');
const stopOffset = -(STOP_IDX - 1) * CELL_H;
reelEls.forEach((el, i) => { renderStrip(el, buildStrip(state.lastRow[i])); el.style.transform = `translate3d(0, ${stopOffset}px, 0)`; });
renderLedger();
syncUI();


const STORAGE_KEY = "eighties_slots_session_v1";
function saveSession() {
  try {
    const payload = {
      bankroll: state.bankroll,
      
      bet: state.bet,
      bonusSpins: state.bonusSpins || 0,
      spinsCount: state.spinsCount || 0,
      streak: state.streak || 0,
      totalWagered: state.totalWagered || 0,
      totalReturned: state.totalReturned || 0,
      maxWin: state.maxWin || 0,
      history: (state.history || []).slice(-25),
      lastRow: state.lastRow
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (_) {}
}
function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (typeof d.bankroll === "number") state.bankroll = d.bankroll;
    if (typeof d.reservedBet === "number") 
    if (typeof d.bet === "number") state.bet = d.bet;
    if (typeof d.bonusSpins === "number") state.bonusSpins = d.bonusSpins;
    if (typeof d.spinsCount === "number") state.spinsCount = d.spinsCount;
    if (typeof d.streak === "number") state.streak = d.streak;
    if (typeof d.totalWagered === "number") state.totalWagered = d.totalWagered;
    if (typeof d.totalReturned === "number") state.totalReturned = d.totalReturned;
    if (typeof d.maxWin === "number") state.maxWin = d.maxWin;
    if (Array.isArray(d.history)) state.history = d.history;
    if (Array.isArray(d.lastRow) && d.lastRow.length === 3) state.lastRow = d.lastRow;
  } catch (_) {}
}


function recordSpinLog(wager, win, hits = []) {
  state.spinsCount = (state.spinsCount || 0) + 1;
  state.totalWagered = (state.totalWagered || 0) + (wager || 0);
  state.totalReturned = (state.totalReturned || 0) + (win || 0);
  if ((win || 0) > (state.maxWin || 0)) state.maxWin = win;
  if (win > wager) state.streak = (state.streak || 0) >= 0 ? (state.streak || 0) + 1 : 1;
  else if (win < wager) state.streak = (state.streak || 0) <= 0 ? (state.streak || 0) - 1 : -1;

  state.history = Array.isArray(state.history) ? state.history : [];
  state.history.unshift({
    ts: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    bet: wager || 0,
    win: win || 0,
    net: (win || 0) - (wager || 0),
    hits: hits.map((h) => h.label + ":" + h.tier)
  });
  state.history = state.history.slice(0, 25);

  const logEl = document.getElementById("history-log") || document.getElementById("spin-history") || document.querySelector(".history-list");
  if (logEl) {
    logEl.innerHTML = state.history
      .map((item) => {
        const sign = item.net >= 0 ? "+" : "-";
        return "<div>#" + (state.spinsCount) + " [" + item.ts + "] Bet $" + item.bet + " -> Win $" + item.win + " (" + sign + "$" + Math.abs(item.net) + ")</div>";
      })
      .join("");
  }
  if (typeof saveSession === "function") saveSession();
}

function releaseSpinLock() {
  state.phase = "IDLE";
  state.handle = null;
  saveSession();
  if (typeof syncUI === "function") syncUI();
}
function resolveRow(row, wager = 0, isNudge = false) {
  try {
  const matrix3x3 = buildMatrix3x3(row);
  const paytableMap = typeof PAYTABLE === "object" && PAYTABLE ? PAYTABLE : {};
  const patternEval = evaluatePatterns(matrix3x3, wager, state.activeMult || 1, paytableMap);
  if (typeof win === "number" && patternEval && typeof patternEval.totalPayout === "number") {
    win = patternEval.totalPayout;
  }
  state.phase = 'EVALUATING'; syncUI();
  const { win, label } = evaluateRow(row, wager);
  state.totalReturned += win; state.bankroll += win; state.spinsCount += 1;
  if (win > 0) {
    state.maxWin = Math.max(state.maxWin, win);
    state.streak = state.streak > 0 ? state.streak + 1 : 1;
    $('status').textContent = `${isNudge ? 'NUDGE ' : ''}${label} — WON $${win}!`;
    audio.win(win >= wager * 10);
    state.history.unshift({ summary: `${isNudge ? 'Nudge ' : ''}${label}`, delta: `+$${win - wager}` });
    state.phase = 'IDLE';
  } else {
    state.streak = state.streak < 0 ? state.streak - 1 : -1;
    state.history.unshift({ summary: `${isNudge ? 'Nudge ' : 'Row '}$${wager}`, delta: `-$${wager}` });
    const cost = nudgeCost(state.lastBet);
    state.phase = !isNudge && state.bankroll >= cost ? "IDLE" : 'IDLE';
    $('status').textContent = state.phase === "IDLE" ? `No hit on row — Nudge Reel 3 for $${cost} or spin.` : (state.bankroll < 25 ? 'Out of bankroll — hit Reset.' : 'No hit on row — spin again.');
  }
  state.history = state.history.slice(0, 8); renderLedger(); syncUI();
  } finally {
    releaseSpinLock();
  }
}

function selectBet(targetBet) {
  if (state.phase === "SLIDING" || state.phase === "EVALUATING" || (state.bonusSpins || 0) > 0) return;
  if (state.bankroll <= 0) return;
  const clamped = Math.max(1, Math.min(Number(targetBet) || 10, state.bankroll));
  state.bet = clamped;
  if (typeof saveSession === "function") saveSession();
  if (typeof syncUI === "function") syncUI();
}




function render3RowCells(reelEl, colSymbols) {
  if (!reelEl) return;
  const cells = reelEl.querySelectorAll(".cell");
  if (cells.length >= 3) {
    const mid = Math.floor(cells.length / 2);
    [-1, 0, 1].forEach((offset, idx) => {
      const target = cells[mid + offset];
      const sym = colSymbols[idx];
      if (target && sym) {
        const symObj = typeof sym === "string" ? (SYMBOLS.find((s) => s.id === sym) || { id: sym, label: sym }) : sym;
        target.dataset.sym = symObj.id;
      }
    });
  }
}

function buildMatrix3x3(rowOrReels) {
  const base = Array.isArray(rowOrReels) ? rowOrReels : (state.lastRow || []);
  return [0, 1, 2].map((col) => {
    const cell = base[col];
    if (Array.isArray(cell)) return cell.slice(0, 3).map((s) => (typeof s === "string" ? s : s?.id || "BAR"));
    const id = typeof cell === "string" ? cell : (cell?.id || "BAR");
    const idx = Math.max(0, SYMBOLS.findIndex((s) => s.id === id));
    const prev = SYMBOLS[(idx - 1 + SYMBOLS.length) % SYMBOLS.length]?.id || id;
    const next = SYMBOLS[(idx + 1) % SYMBOLS.length]?.id || id;
    return [prev, id, next];
  });
}

function evaluatePatterns(reelMatrix, betPerRow, activeMult = 1, paytable = {}) {
  let totalPayout = 0, bonusTriggers = 0;
  const hits = [];
  const scoreLine = (label, cells) => {
    if (!Array.isArray(cells) || cells.length < 3) return;
    const line = cells.slice(0, 3);
    const is888Three = line.every((s) => s === "888");
    if (is888Three) bonusTriggers += 1;
    const wilds = line.filter((s) => s === "WILD").length;
    const nonWilds = line.filter((s) => s !== "WILD");
    const targetThree = nonWilds[0] || "WILD";
    if (line.every((s) => s === targetThree || s === "WILD")) {
      const mult = paytable[targetThree] ?? (is888Three ? 25 : 2);
      const payout = betPerRow * mult * activeMult;
      totalPayout += payout;
      hits.push({ label, tier: "3x", symbol: targetThree, payout, is888: is888Three });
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
      const mult = paytable[sym] ?? 2;
      const payout = Math.round(betPerRow * mult * activeMult * 0.5);
      if (payout > 0) {
        totalPayout += payout;
        hits.push({ label, tier: "2x_HALF", symbol: sym, payout, is888: false });
      }
    }
  };
  for (let r = 0; r < 3; r++) scoreLine("ROW_" + (r + 1), [0, 1, 2].map((c) => (reelMatrix[c] || [])[r]));
  if ((reelMatrix[0] || []).length >= 3 && (reelMatrix[1] || []).length >= 3 && (reelMatrix[2] || []).length >= 3) {
    scoreLine("DIAG_TL_BR", [reelMatrix[0][0], reelMatrix[1][1], reelMatrix[2][2]]);
    scoreLine("DIAG_BL_TR", [reelMatrix[0][2], reelMatrix[1][1], reelMatrix[2][0]]);
  }
  for (let c = 0; c < 3; c++) {
    const col = (reelMatrix[c] || []).slice(0, 3);
    if (col.length === 3) scoreLine("REEL_" + (c + 1) + "_STACK", col);
  }
  return { totalPayout, bonusTriggers, hits };
}

function spin() {
  if (state.phase === 'SLIDING' || state.phase === 'EVALUATING' || state.bankroll < state.bet) return;
  state.phase = 'SLIDING';
  const wager = state.bet; state.lastBet = wager; const alreadyReserved = Math.min(state.reservedBet || 0, wager);
    state.bankroll -= (wager - alreadyReserved);
    
    state.totalWagered += wager;
  syncUI();
  $('status').textContent = 'Sliding pay row...';
  const row = [pickWeighted(), pickWeighted(), pickWeighted()];
  state.lastRow = row;
  const mult = state.turbo ? 0.45 : 1;
  const durations = [950 * mult, 1350 * mult, 1750 * mult];
  let done = 0;
  reelEls.forEach((el, idx) => {
    renderStrip(el, buildStrip(row[idx])); el.classList.add('sliding');
    const start = performance.now(); let lastCell = -1;
    const step = (now) => {
      const t = Math.min(1, (now - start) / durations[idx]);
      const y = stopOffset * easeOutCubic(t);
      el.style.transform = `translate3d(0, ${y}px, 0)`;
      const cell = Math.floor(Math.abs(y) / CELL_H);
      if (cell !== lastCell) { lastCell = cell; audio.tick(); }
      if (t < 1) return requestAnimationFrame(step);
      el.classList.remove('sliding'); audio.stop(idx);
      if (++done === 3) resolveRow(row, wager, false);
    };
    requestAnimationFrame(step);
  });
}

document.getElementById("nudge-btn")?.addEventListener('click', () => {
  if (state.phase !== "IDLE") return;
  const cost = nudgeCost(state.lastBet);
  if (state.bankroll < cost) return;
  state.bankroll -= cost; state.totalWagered += cost;
  state.lastRow[2] = SYMBOLS[(SYMBOLS.findIndex((s) => s.id === state.lastRow[2].id) + 1) % SYMBOLS.length];
  renderStrip(reelEls[2], buildStrip(state.lastRow[2]));
  reelEls[2].style.transform = `translate3d(0, ${stopOffset}px, 0)`;
  resolveRow(state.lastRow, cost, true);
});
$('turbo-btn').addEventListener('click', () => { state.turbo = !state.turbo; syncUI(); });
$('mute-btn').addEventListener('click', () => { audio.muted = !audio.muted; syncUI(); });
$('reset-btn').addEventListener('click', () => { try { localStorage.removeItem(STORAGE_KEY); } catch (_) {} 
  Object.assign(state, { bankroll: DEFAULT_BANKROLL, bet: 25, totalWagered: 0, totalReturned: 0, spinsCount: 0, streak: 0, maxWin: 0, history: [], phase: 'IDLE' });
  $('status').textContent = 'Memory session reset to $1000.'; renderLedger(); syncUI();
});

const sessionModal = $('session-modal');
$('session-btn').addEventListener('click', () => { $('handle-input').value = state.handle || ''; sessionModal.showModal(); });
$('close-session').addEventListener('click', () => sessionModal.close());
$('session-form').addEventListener('submit', (e) => { e.preventDefault(); state.handle = $('handle-input').value.trim() || null; sessionModal.close(); syncUI(); });
$('clear-handle-btn').addEventListener('click', () => { state.handle = null; $('handle-input').value = ''; sessionModal.close(); syncUI(); });

const rootsModal = $('roots-modal');
$('roots-btn').addEventListener('click', () => rootsModal.showModal());
$('close-roots').addEventListener('click', () => rootsModal.close());
rootsModal.addEventListener('click', (e) => { if (e.target === rootsModal) rootsModal.close(); });
$('reseed-btn').addEventListener('click', () => { state.seed = nextSeed(); rng = createRng(state.seed); $('status').textContent = `Rotated PRNG seed to ${state.seed}.`; syncUI(); });

let worker = null;
$('run-sim-btn').addEventListener('click', () => {
  if (worker) worker.terminate();
  worker = new Worker('sim.worker.js');
  $('run-sim-btn').disabled = true;
  $('sim-output').textContent = 'Running 100,000 seeded spins...';
  worker.onmessage = ({ data }) => {
    $('sim-output').textContent = `100k spins · RTP ${data.rtp}% · Hit rate ${data.hitRate}% · Max win $${data.maxWin}`;
    $('run-sim-btn').disabled = false;
  };
  worker.postMessage({ seed: state.seed, spins: 100000, bet: state.bet });
});

$('spin-btn').addEventListener('click', spin);
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && !rootsModal.open && !sessionModal.open) { e.preventDefault(); spin(); } });

document.querySelectorAll(".bet-preset").forEach((btn) => {
  btn.addEventListener("click", () => selectBet(Number(btn.dataset.bet), true));
});
$("bet-max")?.addEventListener("click", () => {
  const available = state.bankroll + (state.reservedBet || 0);
  if (available <= 0) return;
  const stepped = Math.floor(available / 25) * 25;
  selectBet(stepped >= 25 ? stepped : available);
});

$("bet-clear")?.addEventListener("click", () => {
  if (state.phase === "SLIDING" || state.phase === "EVALUATING" || (state.bonusSpins || 0) > 0) return;
  if (state.reservedBet > 0) {
    state.bankroll += state.reservedBet;
    
  }
  state.bet = Math.min(10, state.bankroll);
  if (state.bankroll >= 10) {
    selectBet(10, false);
  } else {
    state.bet = state.bankroll;
    syncUI();
  }
});

// === LEVER ===
const leverArm = $("lever-arm");
const leverKnob = $("lever-knob");
const LEVER_REST = 22;
const LEVER_PULL = 148;
let leverDrag = null;
let leverBusy = false;

function renderLever(deg, mode) {
  if (!leverArm) return;
  leverArm.classList.toggle("dragging", mode === "drag");
  leverArm.classList.toggle("pulled", mode === "pull");
  leverArm.style.transform = "rotate(" + deg + "deg)";
}

function triggerLeverSpin() {
  if (!leverKnob || leverKnob.disabled || leverBusy) return;
  leverBusy = true;
  renderLever(LEVER_PULL, "pull");
  if (typeof audio !== "undefined" && typeof audio.lever === "function") audio.lever();
  spin();
  window.setTimeout(() => {
    renderLever(LEVER_REST, "spring");
    leverBusy = false;
  }, 380);
}

renderLever(LEVER_REST, "spring");

leverKnob?.addEventListener("pointerdown", (e) => {
  if (leverKnob.disabled || leverBusy) return;
  e.preventDefault();
  leverKnob.setPointerCapture(e.pointerId);
  leverDrag = { startY: e.clientY, angle: LEVER_REST, fired: false };
  renderLever(LEVER_REST, "drag");
});

leverKnob?.addEventListener("pointermove", (e) => {
  if (!leverDrag) return;
  const dy = Math.max(0, e.clientY - leverDrag.startY);
  const progress = Math.min(1, dy / 105);
  leverDrag.angle = LEVER_REST + progress * (LEVER_PULL - LEVER_REST);
  renderLever(leverDrag.angle.toFixed(1), "drag");
  if (!leverDrag.fired && progress >= 0.65) {
    leverDrag.fired = true;
    triggerLeverSpin();
  }
});

function finishLeverPointer() {
  if (!leverDrag) return;
  const { angle, fired } = leverDrag;
  leverDrag = null;
  if (!fired && angle >= 78) {
    triggerLeverSpin();
  } else if (!leverBusy) {
    renderLever(LEVER_REST, "spring");
  }
}

leverKnob?.addEventListener("pointerup", finishLeverPointer);
leverKnob?.addEventListener("pointercancel", finishLeverPointer);
leverKnob?.addEventListener("click", (e) => {
  if (e.detail === 0) triggerLeverSpin();
});


loadSession();
if (typeof syncUI === "function") syncUI();

// === CANONICAL BETTING WIRING ===
window.addEventListener("DOMContentLoaded", () => {
  if (window.__bettingWired) return;
  window.__bettingWired = true;

  document.querySelectorAll(".bet-preset").forEach((btn) => {
    btn.addEventListener("click", () => selectBet(Number(btn.dataset.bet)));
  });

  document.getElementById("bet-max")?.addEventListener("click", () => {
    if (state.bankroll <= 0) return;
    selectBet(state.bankroll);
  });

  document.getElementById("bet-clear")?.addEventListener("click", () => {
    if (state.phase === "SLIDING" || state.phase === "EVALUATING" || (state.bonusSpins || 0) > 0) return;
    state.bet = Math.min(10, state.bankroll);
    if (typeof saveSession === "function") saveSession();
    if (typeof syncUI === "function") syncUI();
  });
});
