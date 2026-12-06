# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lumengray123-rgb/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lumengray123-rgb/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A deterministic Kociemba two-phase Rubik's Cube solver in a single Node 22 file (`main.ts`, no dependencies). It reads each scrambled cube from `/input/<id>/cube.txt` (54 facelets, Kociemba order) and writes the shortest solution it finds as `/output/<id>/solution.txt`, solving all 10 cubes of a set in one run.

How it works: all move tables and pruning tables (corner twist × UD-slice, edge flip × UD-slice, corner permutation × slice, edge permutation × slice) are computed at startup from the move definitions, so the repository ships no lookup data. Phase 1 is an IDA* search into the subgroup G1 (oriented corners/edges, UD-slice edges in the slice); for each phase-1 solution found, phase 2 runs a bounded IDA* inside G1, keeping the shortest total. Every search is bounded by fixed node counts, never by the wall clock, so the two graded executions are byte-for-byte identical.

Dev result on the kit's practice set: score 631,461 (all 10 cubes answered, ~19–21 moves each), above the house baseline's 585,405. Slowest execution ~6 s of the 60 s wall budget.

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt`. For local testing, `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override the paths.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nsge187c&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
