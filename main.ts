// Nonogram solver entry: one program answers all 10 instances of a set.
// Node 22 runs `node /bot/main.ts`. Deterministic: the search budget is a
// node count, never the wall clock, so two runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gridText, parsePuzzle, solvePuzzle } from './solver.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Total budgets for the whole set of 10 puzzles. A probe is one trial
// propagation inside cell probing; a node is one propagate call inside
// the search. Budgets are split per puzzle from what is left, so an easy
// puzzle's unused budget rolls to the harder ones. The big 60-70 puzzles
// do not cascade under probing (measured: i007 fixes 1 cell in 16k probes,
// i009 fixes 0), so their budgets are deliberately bounded: the six
// smaller puzzles are the score, the big four get a bounded lottery shot.
const TOTAL_PROBES = 120000;
const TOTAL_NODES = 4000;

const ids = readdirSync(INPUT_DIR).sort();
let probesLeft = TOTAL_PROBES;
let nodesLeft = TOTAL_NODES;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const remaining = ids.length - i;
  const probeBudget = Math.floor(probesLeft / remaining);
  const nodeBudget = Math.floor(nodesLeft / remaining);
  const { grid, probesUsed, nodesUsed } = solvePuzzle(puzzle, probeBudget, nodeBudget);
  probesLeft -= probesUsed;
  nodesLeft -= nodesUsed;
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
}
