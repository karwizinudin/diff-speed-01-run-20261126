# Myers Sprint

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/karwizinudin/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/karwizinudin/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 for the
[diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty: `solve.js` returns exactly what makefun-diff 1.0.0 returns for every
case, and `main.ts` is the driver that reads `/input/cases.json` and writes
`/output/answers.json`.

## How it works

The same rule, a faster representation:

- Lines are cut after every `\n` (a `\r` is part of its line); a last line
  with no `\n` is a line too. The common prefix of lines is kept, then the
  common suffix of the lines left.
- Between them, Myers's greedy search: on each diagonal the path reaching
  furthest into the old text wins, and when a deletion and an insertion reach
  the same point, the deletion's. No edge diagonal is pruned; every run of
  equal lines is followed as far as it goes; the first path to reach both
  ends is the script.
- The patch is `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`,
  then per hunk `@ os ol ns nl` with `=`/`-`/`+` lines, up to 3 kept lines
  before and after each change run, runs at most 6 kept lines apart sharing
  a hunk, deletions before insertions, and a line with no trailing newline
  written with one and followed by `%`.

The speed comes from representation, not a different algorithm:

- the trimmed middle's lines are interned to small integers once, so every
  comparison in the search is an integer comparison on typed arrays;
- the search keeps one `Int32Array` of furthest-x per diagonal per edit
  distance (a snapshot per `d`, storing `x+1` so `0` means "no path" and no
  per-row fill is needed), instead of one heap object per path;
- the edit script is recovered by walking those snapshots backwards,
  re-running each step's snake and checking it lands exactly on the
  recorded point.

## Local check

On the kit's practice set the answers are byte-identical to the house
baseline's (4/4 cases), at roughly 3x the baseline's CPU time
(~2.7–3.1x per case in local CPU-time measurement).

## Files

- `solve.js` — the entry: dependency-free ES module, `run(input)`.
- `main.ts` — the driver: reads `/input/cases.json`, answers each case with
  `run`, writes `/output/answers.json`.
- `package.json` — `{"type": "module"}`.
