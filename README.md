# Nonogram solver

A deterministic nonogram solver for the make.fun bounty
"Build the best nonogram solver, 2 December 2026"
(`nonogram-solver-01-run-20261202`).

## How it works

- **Exact line solving** (`solver.ts`): for each row and column, a
  placement-counting dynamic program counts every placement consistent
  with the known cells and fixes the cells that agree in all of them.
- **Cell probing**: each unknown cell is tried both ways with
  propagation; a value that contradicts fixes the cell to the other
  value. Rounds repeat while fixes cascade, and stop early when a round
  fixes almost nothing (a trickle, not a cascade).
- **Backtracking search**: when probing stalls, the most constrained
  line is branched on — whole-line placement branching when it has few
  placements, otherwise the cell whose fill share is closest to a half.
  Search nodes probe their branch line before branching.
- **Deterministic**: every budget is a node or probe count, never the
  wall clock, so two runs on the same set write the same bytes.

## Practice set

6 of 10 puzzles solved (score 600,000), against the house baseline
line-guess 1.0.0 at 200,000 (2 of 10). One run over the whole set takes
about 8 seconds, far inside the 60-second wall.

## Run

`node main.ts` reads `/input/<id>/puzzle.txt` for each instance and
writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line a
row). `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override the paths.
