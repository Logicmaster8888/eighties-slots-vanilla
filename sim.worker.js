const SYMBOLS = [
  { id: 'WILD',    label: 'WILD',    payout3: 35, weight: 3 },
  { id: 'EIGHT',   label: '888',     payout3: 88, weight: 2 },
  { id: 'DIAMOND', label: 'DIAMOND', payout3: 25, weight: 5 },
  { id: 'BAR',     label: 'BAR',     payout3: 15, weight: 8 },
  { id: 'BELL',    label: 'BELL',    payout3: 10, weight: 11 },
  { id: 'CHERRY',  label: 'CHERRY',  payout3: 6,  weight: 16 },
  { id: 'LEMON',   label: 'LEMON',   payout3: 4,  weight: 18 },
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

function pickWeighted(rng) {
  let r = rng() * TOTAL_WEIGHT;
  for (const s of SYMBOLS) {
    r -= s.weight;
    if (r <= 0) return s;
  }
  return SYMBOLS[SYMBOLS.length - 1];
}

function evaluateRow(row, bet) {
  const nonWilds = row.filter((s) => s.id !== 'WILD');
  if (nonWilds.length === 0) return { win: bet * 35, label: '3x WILD' };
  const targetId = nonWilds[0].id;
  if (nonWilds.every((s) => s.id === targetId)) {
    const sym = SYMBOLS.find((s) => s.id === targetId);
    return { win: bet * sym.payout3, label: `3x ${sym.label}` };
  }
  if (row[0].id === 'CHERRY' && row[1].id === 'CHERRY') {
    return { win: bet * 2, label: '2x CHERRY' };
  }
  return { win: 0, label: null };
}

self.onmessage = ({ data }) => {
  const { seed, spins = 100000, bet = 25 } = data;
  const rng = createRng(seed);
  let wagered = 0, returned = 0, hits = 0, maxWin = 0;

  for (let i = 0; i < spins; i++) {
    wagered += bet;
    const row = [pickWeighted(rng), pickWeighted(rng), pickWeighted(rng)];
    const { win } = evaluateRow(row, bet);
    returned += win;
    if (win > 0) hits++;
    if (win > maxWin) maxWin = win;
  }

  self.postMessage({
    spins,
    rtp: ((returned / wagered) * 100).toFixed(2),
    hitRate: ((hits / spins) * 100).toFixed(2),
    maxWin,
  });
};
