[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=makefun)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Biose-dot/nonogram-solver-20261202/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Biose-dot/nonogram-solver-20261202/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)

# Nonogram Solver

A fast, deterministic nonogram solver for the make.fun "Build the best nonogram solver" bounty. One program answers all 10 instances of a set in a single run, inside the 60-second wall budget.

## How it works

1. **Exact line solving** — each row and column is solved exactly with a forward/backward dynamic program over its block placements, iterated to a fixed point.
2. **Probing** — every unknown cell is tried both ways; a value that contradicts is ruled out, and cells both trials agree on are set.
3. **Depth-first search** — when probing leaves a tractable remainder, DFS with propagation at every node finds a solution.
4. **Greedy alternating projections** — for the largest, probe-resistant instances, rows are repeatedly re-projected toward the columns' closest valid placements, applying a row only when it strictly lowers the total cost.

Everything is deterministic: work is budgeted in line-solve counts, never by the wall clock, so two executions write byte-identical answers.

## Practice score

**600,000 / 1,000,000** on the kit's practice set (6 of 10 instances solved exactly; the house baseline scores 200,000). Slowest execution 5.4 s of the 60 s budget.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt` (`#` filled, `.` empty).
