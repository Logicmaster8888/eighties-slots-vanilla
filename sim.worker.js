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
const PAYLINES = [
  { name: 'MID',  coords: [[0, 1], [1, 1], [2, 1]] },
  { name: 'TOP',  coords: [[0, 0], [1, 0], [2, 0]] },
  { name: 'BOT',  coords: [[0, 2], [1, 2], [2, 2]] },
  { name: 'DIA1', coords: [[0, 0], [1, 1], [2, 2]] },
  { name: 'DIA2', coords: [[0, 2], [1, 1], [2, 0]] },
];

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

function evaluateGrid(grid, bet) {
  const lineBet = Math.max(1, Math.round(bet / PAYLINES.length));
  let totalWin = 0;
  const hitLines = [];

  for (const line of PAYLINES) {
    const syms = line.coords.map(([r, row]) => grid[r][row]);
    const nonWilds = syms.filter((s) => s.id !== 'WILD');

    if (nonWilds.length === 0) {
      totalWin += lineBet * 35;
      hitLines.push(line.name);
      continue;
    }
    const targetId = nonWilds[0].id;
    if (nonWilds.every((s) => s.id === targetId)) {
      const base = SYMBOLS.find((s) => s.id === targetId);
      totalWin += lineBet * base.payout3;
      hitLines.push(line.name);
    } else if (syms[0].id === 'CHERRY' && syms[1].id === 'CHERRY') {
      totalWin += lineBet * 2;
      hitLines.push(line.name);
    }
  }
  return { totalWin, hitLines };
}

self.onmessage = ({ data }) => {
  const { seed, spins = 100000, bet = 25 } = data;
  const rng = createRng(seed);
  let wagered = 0;
  let returned = 0;
  let hits = 0;
  let maxWin = 0;

  for (let i = 0; i < spins; i++) {
    wagered += bet;
    const grid = [
      [pickWeighted(rng), pickWeighted(rng), pickWeighted(rng)],
      [pickWeighted(rng), pickWeighted(rng), pickWeighted(rng)],
      [pickWeighted(rng), pickWeighted(rng), pickWeighted(rng)],
    ];
    const { totalWin } = evaluateGrid(grid, bet);
    returned += totalWin;
    if (totalWin > 0) hits++;
    if (totalWin > maxWin) maxWin = totalWin;
  }

  self.postMessage({
    spins,
    rtp: ((returned / wagered) * 100).toFixed(2),
    hitRate: ((hits / spins) * 100).toFixed(2),
    maxWin,
  });
};
