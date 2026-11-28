# Diff Speed — a faster drop-in for makefun-diff 1.0.0

A fast, dependency-free replacement for make.fun's own `makefun-diff`
1.0.0, written for the
[Diff Speed bounty](https://make.fun/bounty/diff-speed-01-run-20261126).
For every case `{ old, new }` it returns exactly the patch makefun-diff
returns — same lines, same Myers edit script (common prefix, then common
suffix, then the greedy search between them: furthest reach per diagonal,
deletion wins ties, no move past either text's end, no edge pruning,
every equal run followed fully), same hunks (3 context lines, runs at most
6 kept lines apart share a hunk), same header, same `%` marker for a line
with no trailing newline — only faster.

How it is faster: the reference keeps a linked list of path components per
diagonal and allocates objects for every step. This entry instead interns
every distinct line to a small integer id (one `Map` pass; an id stands for
one line plus whether it ends in `\n`), trims the common prefix/suffix on
ids, and runs Myers's search over two `Int32Array` views with the whole V
trace in one flat, growing `Int32Array` (`V[d][k]` at `d*d + (k+d)`).
The winning path is rebuilt afterwards by walking the trace back with the
same choice rule, so the script — and therefore the patch — is identical
to the reference's.

## Files

- `solve.js` — the entrypoint: `run(input)` returns makefun-diff's patch
  for one case, as one JSON string.
- `main.ts` — the driver the harness runs: reads `/input/cases.json`,
  answers each case with `run`, writes `/output/answers.json`.
- `LICENSE` — MIT.

## Local check

Against the kit's practice set (4 cases, 20k–32k lines each) this entry's
answers are byte-identical to the practice reference on every case, and
the whole set runs clearly faster than the house baseline measured beside
it on the same machine.

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
![rank](https://make.fun/badge/diff-speed-01-run-20261126/masaji129980-crypto/diff-speed-01-run-20261126-entry/rank.svg)
![reward](https://make.fun/badge/diff-speed-01-run-20261126/masaji129980-crypto/diff-speed-01-run-20261126-entry/reward.svg)
