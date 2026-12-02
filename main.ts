// Nonogram solver: exact line propagation + probing + DFS, with a deterministic
// greedy alternating-projections fallback for the largest instances.
// Deterministic: no clock, no Math.random; all budgets counted in work units.
// Input:  /input/<id>/puzzle.txt (or MAKEFUN_INPUT_DIR)
// Output: /output/<id>/solution.txt (or MAKEFUN_OUTPUT_DIR), '#' filled, '.' empty.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------- puzzle parsing ----------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return { width, height, rows: lines.slice(1, 1 + height).map(clue), cols: lines.slice(1 + height, 1 + height + width).map(clue) };
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(p, grid) {
  const W = p.width, H = p.height;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const tmp = new Int8Array(Math.max(W, H));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) tmp[x] = grid[y * W + x];
    if (!same(lineClue(tmp.subarray(0, W)), p.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) tmp[y] = grid[y * W + x];
    if (!same(lineClue(tmp.subarray(0, H)), p.cols[x])) return false;
  }
  return true;
}

// ---------- exact line solver (forward/backward DP) ----------
// Reusable scratch, sized for lines up to 128 cells / 64 blocks.
const SC = {
  preE: new Int32Array(129), preF: new Int32Array(129),
  fwd: new Uint8Array(65 * 129), bwd: new Uint8Array(65 * 130),
  canEmpty: new Uint8Array(128), fillMark: new Int32Array(129),
  rowBuf: new Int8Array(128), rowOut: new Int8Array(128),
  colBuf: new Int8Array(128), colOut: new Int8Array(128),
};

// Solve one line exactly. `line` holds 0/1/2 per cell, `clue` the block lengths.
// Writes the cells every consistent placement agrees on into `out`.
// Returns false when no placement fits.
function solveLine(line, clue, out) {
  const L = line.length, k = clue.length;
  const { preE, preF, fwd, bwd, canEmpty, fillMark } = SC;
  for (let i = 0; i < L; i++) {
    preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
    preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => preE[b] - preE[a] === 0;
  const noFilled = (a, b) => preF[b] - preF[a] === 0;
  const W1 = L + 1;
  const W2 = L + 2;
  // Scratch is reused across calls: clear exactly the regions this call uses,
  // so no stale value from a longer/shorter line can leak in.
  fwd.fill(0, 0, (k + 1) * W1);
  bwd.fill(0, 0, (k + 1) * W2);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, pbase = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[pbase + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2, nbase = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[nbase + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) { canEmpty[c] = 0; continue; }
    let ce = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { ce = 1; break; }
    }
    canEmpty[c] = ce;
  }
  for (let i = 0; i <= L; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : (s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : (e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1);
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0, e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------- propagation to a fixed point ----------
// budget = {work, limit}; work counts line solves. Returns 'solved' | 'stuck' |
// 'contradiction' | 'over' (budget exhausted).
function propagate(p, grid, rowDirty, colDirty, budget) {
  const W = p.width, H = p.height;
  const { rowBuf, rowOut, colBuf, colOut } = SC;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) { rowBuf[x] = grid[y * W + x]; if (rowBuf[x] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'over';
      if (!solveLine(rowBuf.subarray(0, W), p.rows[y], rowOut.subarray(0, W))) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; colDirty[x] = 1; more = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) { colBuf[y] = grid[y * W + x]; if (colBuf[y] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'over';
      if (!solveLine(colBuf.subarray(0, H), p.cols[x], colOut.subarray(0, H))) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; rowDirty[y] = 1; more = true; }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

function allDirty(p) {
  return { r: new Uint8Array(p.height).fill(1), c: new Uint8Array(p.width).fill(1) };
}

function countUnknown(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// One trial: copy grid, set cell, propagate from that row/col only.
function trial(p, grid, cell, value, budget) {
  const g = grid.slice();
  g[cell] = value;
  const W = p.width;
  const dr = new Uint8Array(p.height);
  const dc = new Uint8Array(p.width);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const st = propagate(p, g, dr, dc, budget);
  return { grid: g, status: st };
}

// Probing: every unknown cell tried both ways; a value that contradicts is ruled
// out, cells both trials agree on are set. Runs until a full pass moves nothing
// or the budget runs out. Returns 'solved' | 'stuck' | 'contradiction' | 'over'.
function probe(p, grid, budget) {
  const d = allDirty(p);
  let st = propagate(p, grid, d.r, d.c, budget);
  if (st !== 'stuck') return st;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (budget.work > budget.limit) return 'over';
      const a = trial(p, grid, cell, FILLED, budget);
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      const b = trial(p, grid, cell, EMPTY, budget);
      if (budget.work > budget.limit) return 'over';
      if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      let changed = false;
      if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
      else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
      else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) { grid[i] = a.grid[i]; changed = true; }
        }
        if (changed) {
          const dd = allDirty(p);
          const r = propagate(p, grid, dd.r, dd.c, budget);
          if (r !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
    }
  }
  return 'stuck';
}

// The branch cell: first unknown cell of the line with the fewest unknown cells.
function branchCell(p, grid) {
  const W = p.width, H = p.height;
  let best = -1, bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0, first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0, first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

// Depth-first search with propagation at every node. Iterative (explicit stack).
// Returns a solved grid, or null when the budget runs out / the tree is exhausted.
function dfs(p, startGrid, budget) {
  const stack = [{ grid: startGrid.slice(), cell: -1, next: 0 }];
  while (stack.length > 0) {
    if (budget.work > budget.limit) return null;
    const fr = stack[stack.length - 1];
    if (fr.cell === -1) {
      const d = allDirty(p);
      const st = propagate(p, fr.grid, d.r, d.c, budget);
      if (st === 'solved') return fr.grid;
      if (st !== 'stuck') { stack.pop(); continue; }
      fr.cell = branchCell(p, fr.grid);
      fr.next = 0;
    }
    if (fr.next >= 2) { stack.pop(); continue; }
    const v = fr.next === 0 ? FILLED : EMPTY;
    fr.next++;
    const g = fr.grid.slice();
    g[fr.cell] = v;
    stack.push({ grid: g, cell: -1, next: 0 });
  }
  return null;
}

// ---------- min-flip DP (closest valid line) for the fallback search ----------
const MF = {
  dp: new Float64Array(65 * 129), bk: new Int8Array(65 * 129),
  pre: new Int32Array(129),
};

// Closest valid line to `line` under `clue` (fewest flips). Returns {cost, closest}.
function minFlips(line, clue) {
  const L = line.length, k = clue.length;
  const { dp, bk, pre } = MF;
  for (let i = 0; i < L; i++) pre[i + 1] = pre[i] + line[i];
  const costFill = (a, b) => (b - a) - (pre[b] - pre[a]);
  const costEmpty = (a, b) => pre[b] - pre[a];
  const INF = 1e9;
  const W = L + 1;
  for (let j = 0; j <= k; j++) for (let i = 0; i <= L; i++) { dp[j * W + i] = INF; bk[j * W + i] = -1; }
  dp[0] = 0;
  for (let i = 0; i <= L; i++) {
    for (let j = 0; j <= k; j++) {
      const cur = dp[j * W + i];
      if (cur >= INF) continue;
      if (i < L) {
        const c = cur + (line[i] ? 1 : 0);
        if (c < dp[j * W + i + 1]) { dp[j * W + i + 1] = c; bk[j * W + i + 1] = 0; }
      }
      if (j < k) {
        const len = clue[j];
        const e = i + len;
        if (e <= L) {
          let c = cur + costFill(i, e);
          let ni = e;
          if (j < k - 1) {
            if (e >= L) continue;
            c += line[e] ? 1 : 0;
            ni = e + 1;
          }
          if (c < dp[(j + 1) * W + ni]) { dp[(j + 1) * W + ni] = c; bk[(j + 1) * W + ni] = 1; }
        }
      }
    }
  }
  let best = INF, bi = L;
  for (let i = 0; i <= L; i++) {
    const c = dp[k * W + i] + costEmpty(i, L);
    if (c < best) { best = c; bi = i; }
  }
  const out = new Uint8Array(L);
  let j = k, i = bi;
  while (j > 0 && i > 0) {
    const b = bk[j * W + i];
    if (b === 0) { i--; out[i] = 0; }
    else if (b === 1) {
      const len = clue[j - 1];
      let e = i;
      if (j < k) e = i - 1;
      for (let t = e - len; t < e; t++) out[t] = 1;
      i = e - len;
      j--;
    } else break;
  }
  return { cost: best, closest: out };
}

// Seeded LCG (deterministic; no Math.random, no clock).
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// Greedy alternating projections: rows always valid; each sweep re-projects rows
// toward the columns' closest valid placements, applying a row only when it
// strictly lowers the total min-flip cost. Deterministic; bounded sweeps.
function gap(p, grid, maxSweeps, rngSeed) {
  const W = p.width, H = p.height;
  const rnd = makeRng(rngSeed);
  const colArr = new Uint8Array(H);
  const rowArr = new Uint8Array(W);
  const colCost = new Int32Array(W);
  const evalCol = (x) => {
    for (let y = 0; y < H; y++) colArr[y] = grid[y * W + x];
    colCost[x] = minFlips(colArr, p.cols[x]).cost;
    return colCost[x];
  };
  let total = 0;
  for (let x = 0; x < W; x++) total += evalCol(x);
  if (total === 0) return { solved: true, grid };
  const slackOf = (y) => W - p.rows[y].reduce((a, b) => a + b, 0) - (p.rows[y].length ? p.rows[y].length - 1 : 0);
  const randomPlacement = (y) => {
    const clue = p.rows[y];
    const k = clue.length;
    if (k === 0) return [];
    const slack = slackOf(y);
    const gaps = new Array(k + 1).fill(0);
    let rem = slack;
    for (let g = 0; g < k; g++) { const v = (rnd() * (rem + 1)) | 0; gaps[g] = v; rem -= v; }
    gaps[k] = rem;
    const starts = [];
    let pos = gaps[0];
    for (let j = 0; j < k; j++) { starts.push(pos); pos += clue[j] + 1 + gaps[j + 1]; }
    return starts;
  };
  const setRow = (y, starts) => {
    for (let x = 0; x < W; x++) grid[y * W + x] = 0;
    starts.forEach((s, j) => { for (let t = 0; t < p.rows[y][j]; t++) grid[y * W + s + t] = 1; });
  };
  let bestTotal = total;
  let bestGrid = grid.slice();
  let stallSweeps = 0;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    if (total === 0) return { solved: true, grid };
    const targets = [];
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) colArr[y] = grid[y * W + x];
      targets.push(minFlips(colArr, p.cols[x]).closest);
    }
    let changed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) rowArr[x] = targets[x][y];
      const cand = minFlips(rowArr, p.rows[y]).closest;
      const affected = [];
      for (let x = 0; x < W; x++) if (cand[x] !== grid[y * W + x]) affected.push(x);
      if (affected.length === 0) continue;
      let delta = 0;
      for (const x of affected) {
        for (let yy = 0; yy < H; yy++) colArr[yy] = grid[yy * W + x];
        colArr[y] = cand[x];
        delta += minFlips(colArr, p.cols[x]).cost - colCost[x];
      }
      if (delta < 0) {
        for (const x of affected) grid[y * W + x] = cand[x];
        for (const x of affected) { const old = colCost[x]; total += evalCol(x) - old; }
        changed++;
      }
    }
    if (total < bestTotal) { bestTotal = total; bestGrid = grid.slice(); }
    if (total === 0) return { solved: true, grid };
    if (changed === 0) {
      stallSweeps++;
      if (stallSweeps >= 3) {
        for (let t = 0; t < 6; t++) {
          const y = (rnd() * H) | 0;
          setRow(y, randomPlacement(y));
        }
        total = 0;
        for (let x = 0; x < W; x++) total += evalCol(x);
        stallSweeps = 0;
      }
    } else stallSweeps = 0;
  }
  return { solved: false, grid: bestGrid };
}

// ---------- per-instance driver ----------
const GLOBAL = { work: 0, limit: 700000 };

function solvePuzzle(p, index) {
  const W = p.width, H = p.height;
  const grid = new Int8Array(W * H);
  const budget = GLOBAL;
  // Large instances are probe-resistant: cap the probe so it cannot eat the
  // budget the smaller instances still need. A short probe is enough to tell
  // whether the instance is tractable at all.
  const large = W * H > 2500;
  let savedLimit = 0;
  if (large) { savedLimit = budget.limit; budget.limit = budget.work + 20000; }
  const st = probe(p, grid, budget);
  if (large) budget.limit = savedLimit;
  if (st === 'solved') return grid;
  const unk = countUnknown(grid);
  // 2) DFS when the remaining search space looks tractable
  if (unk <= 300 && st !== 'over') {
    const sol = dfs(p, grid, budget);
    if (sol) return sol;
  }
  // 3) greedy alternating projections for the large, probe-resistant instances
  // start GAP from leftmost row placements (rows valid)
  const start = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let pos = 0;
    p.rows[y].forEach((len) => { for (let t = 0; t < len; t++) start[y * W + pos + t] = 1; pos += len + 1; });
  }
  const r = gap(p, start, 30, 12345 + index * 7919);
  if (r.solved) return Int8Array.from(r.grid, (v) => (v === 1 ? FILLED : EMPTY));
  // unsolved: best-effort valid-format grid (rows valid, columns as close as found)
  return Int8Array.from(r.grid, (v) => (v === 1 ? FILLED : EMPTY));
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const idx = Number(id.slice(1)) || 0;
  const sol = solvePuzzle(p, idx);
  const rows = [];
  for (let y = 0; y < p.height; y++) {
    let line = '';
    for (let x = 0; x < p.width; x++) line += sol[y * p.width + x] === FILLED ? '#' : '.';
    rows.push(line);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
