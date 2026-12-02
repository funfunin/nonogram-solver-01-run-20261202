// Nonogram solver core: exact line solving by placement-counting DP,
// constraint propagation to a fixed point, and deterministic backtracking
// search. No clock, no randomness: every budget is a node count, so two
// runs on the same set write the same bytes.
//
// Cell values: -1 unknown, 0 empty, 1 filled.
// A "node" is one propagate call inside the search. Propagation inside a
// search child is incremental: only the lines touched by the branch
// assignment are seeded, because the parent was already at a fixed point.

export const UNKNOWN = -1;
export const EMPTY = 0;
export const FILLED = 1;

export interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

export function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// Scratch space reused across line analyses of one puzzle. Sized for the
// longest line and the most blocks any of its lines can hold.
export interface Scratch {
  cnt: Int32Array;
  suf: Int32Array;
  fill: Int32Array;
  empty: Int32Array;
  emptyPref: Int32Array;
  diff: Int32Array;
  stride: number;
}

export function makeScratch(maxLen: number, maxBlocks: number): Scratch {
  const stride = maxBlocks + 1;
  return {
    cnt: new Int32Array((maxLen + 1) * stride),
    suf: new Int32Array((maxLen + 1) * stride),
    fill: new Int32Array(maxLen),
    empty: new Int32Array(maxLen),
    emptyPref: new Int32Array(maxLen + 1),
    diff: new Int32Array(maxLen + 1),
    stride,
  };
}

// Analyse one line against its clue, counting (up to cap) how many
// consistent placements exist, and for each cell how many of them fill it
// and how many leave it empty. Returns the total placement count (capped).
// Fill counts are exact up to the cap when cap is small; with cap 1 they
// are booleans, which is all the line solver needs.
export function lineAnalysis(
  clue: number[],
  line: Int8Array,
  sc: Scratch,
  cap: number,
): number {
  const n = line.length;
  const m = clue.length;
  const st = sc.stride;
  const cnt = sc.cnt;
  const suf = sc.suf;
  const at = (i: number, j: number): number => i * st + j;
  const add = (a: number, b: number): number => {
    const s = a + b;
    return s > cap ? cap : s;
  };
  const mul = (a: number, b: number): number => {
    const p = a * b;
    return p > cap ? cap : p;
  };
  // Prefix sums of known-empty cells: a block start..end-1 is placeable
  // exactly when emptyPref[end] - emptyPref[start] === 0.
  const emptyPref = sc.emptyPref;
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const blockOk = (start: number, end: number): boolean =>
    emptyPref[end] - emptyPref[start] === 0;

  // cnt[i][j]: ways to place the first j blocks inside the first i cells.
  for (let j = 0; j <= m; j++) cnt[at(0, j)] = j === 0 ? 1 : 0;
  for (let i = 1; i <= n; i++) {
    cnt[at(i, 0)] = line[i - 1] !== FILLED ? cnt[at(i - 1, 0)] : 0;
    for (let j = 1; j <= m; j++) {
      let ways = 0;
      if (line[i - 1] !== FILLED) ways = add(ways, cnt[at(i - 1, j)]);
      const b = clue[j - 1];
      const start = i - b;
      if (start >= 0 && blockOk(start, i)) {
        if (start === 0) {
          ways = add(ways, cnt[at(0, j - 1)]);
        } else if (line[start - 1] !== FILLED) {
          ways = add(ways, cnt[at(start - 1, j - 1)]);
        }
      }
      cnt[at(i, j)] = ways;
    }
  }
  const total = cnt[at(n, m)];

  // suf[i][j]: ways to place blocks j..m-1 inside cells i..n-1.
  for (let j = 0; j <= m; j++) suf[at(n, j)] = j === m ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    suf[at(i, m)] = line[i] !== FILLED ? suf[at(i + 1, m)] : 0;
    for (let j = m - 1; j >= 0; j--) {
      let ways = 0;
      if (line[i] !== FILLED) ways = add(ways, suf[at(i + 1, j)]);
      const b = clue[j];
      const end = i + b;
      if (end <= n && blockOk(i, end)) {
        if (end === n) {
          ways = add(ways, suf[at(n, j + 1)]);
        } else if (line[end] !== FILLED) {
          ways = add(ways, suf[at(end + 1, j + 1)]);
        }
      }
      suf[at(i, j)] = ways;
    }
  }

  // Per-cell fill counts via a difference array: for every block k and
  // every start s that admits a completion, the placements with block k
  // at s cover cells s..s+b-1, each gaining pre*post placements.
  const diff = sc.diff;
  for (let i = 0; i <= n; i++) diff[i] = 0;
  for (let k = 0; k < m; k++) {
    const b = clue[k];
    for (let s = 0; s + b <= n; s++) {
      const e = s + b;
      if (!blockOk(s, e)) continue;
      const pre = s === 0 ? (k === 0 ? 1 : 0)
        : line[s - 1] !== FILLED ? cnt[at(s - 1, k)] : 0;
      if (pre === 0) continue;
      const post = e === n ? (k + 1 === m ? 1 : 0)
        : line[e] !== FILLED ? suf[at(e + 1, k + 1)] : 0;
      if (post === 0) continue;
      const v = mul(pre, post);
      diff[s] += v;
      diff[e] -= v;
    }
  }
  const fill = sc.fill;
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += diff[c];
    fill[c] = run > cap ? cap : run;
  }
  // Per-cell empty counts: placements with j blocks before c and the
  // rest after c.
  const empty = sc.empty;
  for (let c = 0; c < n; c++) {
    let em = 0;
    for (let j = 0; j <= m; j++) {
      em = add(em, mul(cnt[at(c, j)], suf[at(c + 1, j)]));
    }
    empty[c] = em;
  }
  return total;
}

// Solve one line exactly: every cell that is filled in all consistent
// placements becomes filled, every cell empty in all of them becomes
// empty. Returns false on contradiction (no placement fits). `changed`
// collects the indices that changed, in increasing order.
export function solveLine(
  clue: number[],
  line: Int8Array,
  sc: Scratch,
  changed: number[],
): boolean {
  changed.length = 0;
  const total = lineAnalysis(clue, line, sc, 1);
  if (total === 0) return false;
  for (let c = 0; c < line.length; c++) {
    if (line[c] !== UNKNOWN) continue;
    if (sc.fill[c] > 0 && sc.empty[c] === 0) {
      line[c] = FILLED;
      changed.push(c);
    } else if (sc.empty[c] > 0 && sc.fill[c] === 0) {
      line[c] = EMPTY;
      changed.push(c);
    }
  }
  return true;
}

// Propagate rows and columns to a fixed point. `grid` is row-major
// (height x width). With seedRows/seedCols given (search children), only
// those lines start dirty; with null seeds every line starts dirty (the
// root call). Returns 'solved' when no cell is unknown, 'contradiction'
// when some line has no consistent placement, else 'stuck'.
export function propagate(
  p: Puzzle,
  grid: Int8Array,
  sc: Scratch,
  seedRows: number[] | null,
  seedCols: number[] | null,
): 'solved' | 'stuck' | 'contradiction' {
  const { width: W, height: H } = p;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  const rowQ: number[] = [];
  const colQ: number[] = [];
  if (seedRows === null) {
    for (let y = 0; y < H; y++) { rowDirty[y] = 1; rowQ.push(y); }
  } else {
    for (const y of seedRows) {
      if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
    }
  }
  if (seedCols === null) {
    for (let x = 0; x < W; x++) { colDirty[x] = 1; colQ.push(x); }
  } else {
    for (const x of seedCols) {
      if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
    }
  }
  let rHead = 0;
  let cHead = 0;
  const line = new Int8Array(Math.max(W, H));
  const changed: number[] = [];
  let unknown = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknown++;

  while (rHead < rowQ.length || cHead < colQ.length) {
    while (rHead < rowQ.length) {
      const y = rowQ[rHead++];
      rowDirty[y] = 0;
      const off = y * W;
      for (let x = 0; x < W; x++) line[x] = grid[off + x];
      const sub = line.subarray(0, W);
      if (!solveLine(p.rows[y], sub, sc, changed)) return 'contradiction';
      for (const x of changed) {
        grid[off + x] = sub[x];
        unknown--;
        if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
      }
    }
    while (cHead < colQ.length) {
      const x = colQ[cHead++];
      colDirty[x] = 0;
      for (let y = 0; y < H; y++) line[y] = grid[y * W + x];
      const sub = line.subarray(0, H);
      if (!solveLine(p.cols[x], sub, sc, changed)) return 'contradiction';
      for (const y of changed) {
        grid[y * W + x] = sub[y];
        unknown--;
        if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
      }
    }
  }
  return unknown === 0 ? 'solved' : 'stuck';
}

// Count the consistent placements of one line (capped), and the per-cell
// fill counts (capped), for branch selection.
export function linePlacements(
  clue: number[],
  line: Int8Array,
  sc: Scratch,
  cap: number,
): { total: number; fill: Int32Array } {
  const total = lineAnalysis(clue, line, sc, cap);
  return { total, fill: sc.fill };
}

// Enumerate every placement of a line consistent with its known cells.
// Each placement is a full line (0 empty, 1 filled). Used only when a
// line has very few placements, so the count stays small.
export function enumeratePlacements(
  clue: number[],
  line: Int8Array,
  cap: number,
): Int8Array[] {
  const n = line.length;
  const m = clue.length;
  const out: Int8Array[] = [];
  const place = (k: number, from: number, filled: Int8Array): void => {
    if (out.length >= cap) return;
    if (k === m) {
      // Every known-filled cell must be covered by some block.
      for (let c = from; c < n; c++) if (line[c] === FILLED) return;
      out.push(filled.slice());
      return;
    }
    const b = clue[k];
    // Latest start that still leaves room for the remaining blocks.
    let rest = 0;
    for (let j = k + 1; j < m; j++) rest += clue[j] + 1;
    const last = n - b - rest;
    for (let s = from; s <= last; s++) {
      if (s > 0 && line[s - 1] === FILLED) break; // separator cell is filled: no later start works
      let ok = true;
      for (let c = s; c < s + b; c++) {
        if (line[c] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      // No known-filled cell may sit in the gap before this block.
      let gapOk = true;
      for (let c = from; c < s; c++) {
        if (line[c] === FILLED) { gapOk = false; break; }
      }
      if (!gapOk) break;
      for (let c = s; c < s + b; c++) filled[c] = FILLED;
      place(k + 1, s + b + 1, filled);
      for (let c = s; c < s + b; c++) filled[c] = EMPTY;
      if (out.length >= cap) return;
    }
  };
  place(0, 0, new Int8Array(n).fill(EMPTY));
  return out;
}

// Deterministic depth-first search. `budget` is a node count shared by the
// caller across puzzles; each propagate call inside the search spends one
// node. Returns the solved grid, or null when the budget ran out or the
// puzzle has no solution (the puzzles here always have one).
export interface SearchState {
  nodesLeft: number;
  probesLeft: number;
  aborted: boolean;
}

export function search(
  p: Puzzle,
  grid: Int8Array,
  sc: Scratch,
  st: SearchState,
  skipRootPropagate = false,
): Int8Array | null {
  const { width: W, height: H } = p;
  // Pick the most constrained line: fewest consistent placements (> 1)
  // among the lines with the fewest unknown cells. Returns null when no
  // line has unknowns.
  const line = new Int8Array(Math.max(W, H));
  interface Pick {
    kind: number;
    idx: number;
    total: number;
    fill: Int32Array;
    len: number;
  }
  const pickBranch = (g: Int8Array): Pick | null => {
    const cand: { kind: number; idx: number; unk: number }[] = [];
    for (let y = 0; y < H; y++) {
      let unk = 0;
      for (let x = 0; x < W; x++) if (g[y * W + x] === UNKNOWN) unk++;
      if (unk > 0) cand.push({ kind: 0, idx: y, unk });
    }
    for (let x = 0; x < W; x++) {
      let unk = 0;
      for (let y = 0; y < H; y++) if (g[y * W + x] === UNKNOWN) unk++;
      if (unk > 0) cand.push({ kind: 1, idx: x, unk });
    }
    if (cand.length === 0) return null;
    cand.sort((a, b) => a.unk - b.unk);
    let bestKind = -1;
    let bestIdx = -1;
    let bestTotal = 9; // we only care about counts up to 8
    let bestFill: Int32Array | null = null;
    const shortList = cand.slice(0, 8);
    for (const c of shortList) {
      const clue = c.kind === 0 ? p.rows[c.idx] : p.cols[c.idx];
      const len = c.kind === 0 ? W : H;
      for (let i = 0; i < len; i++) {
        line[i] = c.kind === 0 ? g[c.idx * W + i] : g[i * W + c.idx];
      }
      const { total, fill } = linePlacements(clue, line.subarray(0, len), sc, 9);
      if (total > 1 && total < bestTotal) {
        bestKind = c.kind;
        bestIdx = c.idx;
        bestTotal = total;
        bestFill = fill.slice(0, len);
      }
    }
    if (bestIdx < 0) {
      // No line in the shortlist had 2..8 placements: fall back to the
      // most constrained line overall and branch on one of its cells.
      const c = cand[0];
      bestKind = c.kind;
      bestIdx = c.idx;
      const clue = c.kind === 0 ? p.rows[c.idx] : p.cols[c.idx];
      const len = c.kind === 0 ? W : H;
      for (let i = 0; i < len; i++) {
        line[i] = c.kind === 0 ? g[c.idx * W + i] : g[i * W + c.idx];
      }
      const { total, fill } = linePlacements(clue, line.subarray(0, len), sc, 9);
      if (total <= 1) return null; // fully decided line: cannot happen here
      bestTotal = total;
      bestFill = fill.slice(0, len);
    }
    return {
      kind: bestKind,
      idx: bestIdx,
      total: bestTotal,
      fill: bestFill as Int32Array,
      len: bestKind === 0 ? W : H,
    };
  };

  const dfs = (
    g: Int8Array,
    seedRows: number[] | null,
    seedCols: number[] | null,
  ): Int8Array | null => {
    if (st.nodesLeft <= 0) { st.aborted = true; return null; }
    st.nodesLeft--;
    let status = propagate(p, g, sc, seedRows, seedCols);
    if (status === 'contradiction') return null;
    // Probe the most constrained line's cells while it keeps fixing some:
    // each probe that contradicts fixes a cell for free, which often
    // collapses the node without branching at all.
    let pick: Pick | null = null;
    let probedFixed = false;
    while (status === 'stuck' && st.probesLeft > 0) {
      pick = pickBranch(g);
      if (pick === null) break;
      const cells: [number, number][] = [];
      for (let c = 0; c < pick.len; c++) {
        const v = pick.kind === 0 ? g[pick.idx * W + c] : g[c * W + pick.idx];
        if (v === UNKNOWN) {
          cells.push(pick.kind === 0 ? [c, pick.idx] : [pick.idx, c]);
        }
      }
      if (cells.length === 0) break;
      if (probeCells(p, g, sc, st, cells) === 0) break;
      probedFixed = true;
      status = countUnknown(g) === 0 ? 'solved' : 'stuck';
    }
    if (status === 'solved') return g;
    if (pick === null || probedFixed) pick = pickBranch(g);
    if (pick === null) return null;
    const bestKind = pick.kind;
    const bestIdx = pick.idx;
    const bestTotal = pick.total;
    const bestFill = pick.fill;

    if (bestTotal <= 8) {
      // Branch over the whole line's placements: each child fixes the line.
      const clue = bestKind === 0 ? p.rows[bestIdx] : p.cols[bestIdx];
      const len = bestKind === 0 ? W : H;
      for (let c = 0; c < len; c++) {
        line[c] = bestKind === 0 ? g[bestIdx * W + c] : g[c * W + bestIdx];
      }
      const placements = enumeratePlacements(clue, line.subarray(0, len), 8);
      if (placements.length === bestTotal) {
        for (const pl of placements) {
          const child = g.slice();
          const seedR: number[] = [];
          const seedC: number[] = [];
          if (bestKind === 0) {
            seedR.push(bestIdx);
            for (let c = 0; c < len; c++) {
              if (g[bestIdx * W + c] === UNKNOWN) {
                child[bestIdx * W + c] = pl[c];
                seedC.push(c);
              }
            }
          } else {
            seedC.push(bestIdx);
            for (let c = 0; c < len; c++) {
              if (g[c * W + bestIdx] === UNKNOWN) {
                child[c * W + bestIdx] = pl[c];
                seedR.push(c);
              }
            }
          }
          const r = dfs(child, seedR, seedC);
          if (r !== null) return r;
          if (st.aborted) return null;
        }
        return null;
      }
      // Enumeration stopped early (count was capped): fall through to cell
      // branching below.
    }

    // Branch on one cell of the most constrained line: the cell whose fill
    // share is closest to a half, trying the majority value first.
    const len = bestKind === 0 ? W : H;
    const total = bestTotal;
    let cell = -1;
    let cellScore = 2;
    let cellFill = 0;
    for (let c = 0; c < len; c++) {
      const v = bestKind === 0 ? g[bestIdx * W + c] : g[c * W + bestIdx];
      if (v !== UNKNOWN) continue;
      const f = (bestFill as Int32Array)[c];
      const share = f / total;
      const score = Math.abs(share - 0.5);
      if (score < cellScore) { cellScore = score; cell = c; cellFill = f; }
    }
    if (cell < 0) return null;
    const firstVal = cellFill * 2 >= total ? FILLED : EMPTY;
    const off = bestKind === 0 ? bestIdx * W + cell : cell * W + bestIdx;
    const seedR = bestKind === 0 ? [bestIdx] : [cell];
    const seedC = bestKind === 0 ? [cell] : [bestIdx];
    for (const v of [firstVal, 1 - firstVal]) {
      const child = g.slice();
      child[off] = v;
      const r = dfs(child, seedR, seedC);
      if (r !== null) return r;
      if (st.aborted) return null;
    }
    return null;
  };

  return dfs(grid, skipRootPropagate ? [] : null, skipRootPropagate ? [] : null);
}

// Solve one puzzle within a probe budget and a node budget. Pipeline:
// propagate to a fixed point, probe until it stalls, then DFS on what is
// left. Returns the grid (solved when `solved` is true) and the budgets
// spent, so the caller can roll leftovers to the next puzzle.
export function solvePuzzle(
  p: Puzzle,
  probeBudget: number,
  nodeBudget: number,
): { grid: Int8Array; solved: boolean; probesUsed: number; nodesUsed: number } {
  const { width: W, height: H } = p;
  let maxBlocks = 0;
  for (const c of [...p.rows, ...p.cols]) maxBlocks = Math.max(maxBlocks, c.length);
  const sc = makeScratch(Math.max(W, H), maxBlocks);
  const grid = new Int8Array(W * H).fill(UNKNOWN);
  propagate(p, grid, sc, null, null);
  const pst: ProbeState = { probesLeft: probeBudget };
  const probeStatus = probe(p, grid, sc, pst);
  if (probeStatus === 'solved') {
    return { grid, solved: true, probesUsed: probeBudget - pst.probesLeft, nodesUsed: 0 };
  }
  // The search shares the probe budget that root probing did not spend,
  // but only when root probing left few unknowns: on a loose puzzle
  // (thousands of unknowns left) in-node probing finds nothing and only
  // burns the budget, and deep DFS is a lottery ticket, so both are
  // capped hard there.
  const unk = countUnknown(grid);
  const searchProbes = unk < 300 ? pst.probesLeft : 0;
  const searchNodes = unk > 1000 ? Math.min(nodeBudget, 300) : nodeBudget;
  const st: SearchState = { nodesLeft: searchNodes, probesLeft: searchProbes, aborted: false };
  const solvedGrid = search(p, grid, sc, st, true);
  // Probes spent = root probing's share + whatever the search spent.
  const totalProbesUsed = (probeBudget - pst.probesLeft) + (searchProbes - st.probesLeft);
  if (solvedGrid !== null) {
    return { grid: solvedGrid, solved: true, probesUsed: totalProbesUsed, nodesUsed: searchNodes - st.nodesLeft };
  }
  // Budgets exhausted (or no solution): the grid already holds every cell
  // propagation and probing could fix, so answer with it.
  return { grid, solved: false, probesUsed: totalProbesUsed, nodesUsed: searchNodes - st.nodesLeft };
}

// Render a grid as the answer file: '#' filled, '.' everything else,
// one line a row, newline after each line.
export function gridText(p: Puzzle, grid: Int8Array): string {
  const { width: W, height: H } = p;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// Cell probing: for every unknown cell, try both values with propagation.
// A value that contradicts fixes the cell to the other value, and the fix
// is propagated at once. Rounds repeat until a round fixes nothing, the
// grid is solved, or the probe budget (a count of trial propagations)
// runs out. Probing is what cracks random puzzles: line solving alone
// leaves almost every cell unknown at 50% density, while probing fixes
// an accelerating share of them each round.
export interface ProbeState {
  probesLeft: number;
}

export function probe(
  p: Puzzle,
  grid: Int8Array,
  sc: Scratch,
  st: ProbeState,
): 'solved' | 'stuck' | 'contradiction' {
  const { width: W, height: H } = p;
  for (;;) {
    let fixed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const off = y * W + x;
        if (grid[off] !== UNKNOWN) continue;
        if (st.probesLeft <= 0) return 'stuck';
        for (const v of [FILLED, EMPTY]) {
          if (grid[off] !== UNKNOWN) break; // fixed by an earlier trial
          const trial = grid.slice();
          trial[off] = v;
          st.probesLeft--;
          if (propagate(p, trial, sc, [y], [x]) === 'contradiction') {
            grid[off] = 1 - v;
            fixed++;
            propagate(p, grid, sc, [y], [x]);
            break;
          }
          if (st.probesLeft <= 0) return 'stuck';
        }
      }
    }
    if (fixed === 0) break;
    let unknown = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknown++;
    if (unknown === 0) return 'solved';
    // Adaptive stop: a round that fixes almost nothing on a big grid is a
    // trickle, not a cascade — more rounds will not crack it (measured:
    // the 60-70 puzzles fix 0-30 cells a round and stall with ~4,000
    // unknowns left, while a cascading puzzle fixes an accelerating
    // share). Stop probing and hand the puzzle to the search instead.
    if (fixed < 50 && fixed * 100 < unknown) break;
  }
  let unknown = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknown++;
  return unknown === 0 ? 'solved' : 'stuck';
}

// Probe a given list of cells: for each unknown one, try both values with
// propagation; a value that contradicts fixes the cell to the other value
// (propagated at once). Returns how many cells were fixed. Each trial
// propagation spends one probe from the shared budget.
export function probeCells(
  p: Puzzle,
  grid: Int8Array,
  sc: Scratch,
  pst: ProbeState,
  cells: [number, number][],
): number {
  const { width: W } = p;
  let fixed = 0;
  for (const [x, y] of cells) {
    const off = y * W + x;
    if (grid[off] !== UNKNOWN) continue;
    for (const v of [FILLED, EMPTY]) {
      if (grid[off] !== UNKNOWN) break;
      if (pst.probesLeft <= 0) return fixed;
      const trial = grid.slice();
      trial[off] = v;
      pst.probesLeft--;
      if (propagate(p, trial, sc, [y], [x]) === 'contradiction') {
        grid[off] = 1 - v;
        fixed++;
        propagate(p, grid, sc, [y], [x]);
        break;
      }
    }
  }
  return fixed;
}

// Count the unknown cells of a grid.
export function countUnknown(grid: Int8Array): number {
  let u = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) u++;
  return u;
}
