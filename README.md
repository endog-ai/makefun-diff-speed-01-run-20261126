# makefun-diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/endog-ai/makefun-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/endog-ai/makefun-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: it answers exactly as makefun-diff does on every case, in less CPU time.

`run(input)` returns make.fun's own patch of `{ old, new }`, two texts, as one JSON string. Lines are cut after every `\n` (a `\r` is part of its line, a last line with no `\n` is a line too); the common prefix of lines is kept, then the common suffix of the lines left; between them Myers's greedy search runs, keeping on each diagonal the path reaching furthest into the old text and, when a deletion and an insertion reach the same point, taking the deletion's, never moving past either text's end, pruning no edge diagonal, and following every run of lines equal in both as far as it goes; the first path to reach both ends is the script. The patch is `makefun-diff/1` with hunks of 3 kept lines of context, deletions before insertions in each change run, and `%` after a line that ends its text with no newline.

How it is faster: lines are interned to small integers once (one shared map for both texts), so every comparison in the search is an integer compare; the middle is split at certified anchors — runs of at least 8 lines, consecutive in both texts, each occurring exactly once in each text — which no shortest path can skip, so each gap between anchors is a small independent subproblem; each gap is solved by the exact search, whose furthest-x frontier lives in flat `Int32Array` rows (one row per edit depth, indexed by diagonal) and whose script is recovered by walking those rows back from the end, re-applying the same deletion-wins tie-break at each step; the patch is built from a few large joins over the line arrays instead of one string per line.

`main.ts` is the program the harness runs: it reads every case from `/input/cases.json`, answers each with `run`, and writes `/output/answers.json`. It is the house baseline's driver, kept unchanged.

## Run it

```sh
node main.ts
```

with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` standing in for `/input` and `/output` outside a container. Node 22 or later, no dependencies.

## License

MIT. See [LICENSE](LICENSE).
