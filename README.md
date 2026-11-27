# FastDiff — a faster drop-in for makefun-diff

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/jontumpil/makefun-diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/jontumpil/makefun-diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![License](https://img.shields.io/github/license/jontumpil/makefun-diff-speed-01)](https://github.com/jontumpil/makefun-diff-speed-01/blob/main/LICENSE)

`solve.js` exports `run(input)`, which returns exactly the patch makefun-diff 1.0.0 returns for `{ old, new }` — byte for byte — in less CPU time. `main.ts` is the harness driver: it reads `/input/cases.json`, answers each case with `run`, and writes `/output/answers.json`.

## How it stays identical

The patch is a pure function of one edit script: trim the common prefix of lines, then the common suffix of the rest; between them, Myers's greedy search keeping on each diagonal the path that reaches furthest into the old text, preferring the deletion when a deletion and an insertion reach the same point, never moving past either text's end, never pruning an edge diagonal, and following every run of equal lines to its end. This entry runs that same search and makes the same choice at every step.

## How it is faster

- Lines are interned to integer ids once per case, so every comparison in the search is an integer comparison.
- The frontier is one `Int32Array` per edit count — no per-cell path objects or linked lists.
- The winning script is recovered by walking the stored frontier rows back from the end, re-making the search's own choice at each step from the same two candidate values the forward pass compared.

## Local practice results

On the kit's practice set (4 cases, 21k–32k lines each), this entry's answers are byte-identical to the reference `expected.json`, and `run()` takes about 2.2× less CPU than the house baseline measured beside it on the same machine. A 30,000-case randomized fuzz against makefun-diff (heavy line repetition, CRLF mixes, bare endings, swaps and moved blocks) also matched byte for byte.

## License

MIT — see [LICENSE](https://github.com/jontumpil/makefun-diff-speed-01/blob/main/LICENSE).
