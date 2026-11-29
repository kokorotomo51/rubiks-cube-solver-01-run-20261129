# Rubik's Cube Solver

A Kociemba two-phase solver written from scratch: phase 1 reaches the subgroup of
oriented, slice-placed cubes, phase 2 finishes with quarter turns of U/D and half
turns of the other faces. Each cube is searched under a fixed node budget on three
whole-cube orientations, keeping the shortest solution found, so two runs write
the same bytes. One program answers all ten instances of a set.

[![Badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kokorotomo51/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kokorotomo51/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Bounty: [rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Run locally on the practice set:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
