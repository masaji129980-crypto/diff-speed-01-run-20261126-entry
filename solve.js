// Fast drop-in for makefun-diff 1.0.0 (diff-speed-01-run-20261126).
//
// What it must return: for { old, new }, exactly the patch makefun-diff
// 1.0.0 returns — same lines, same Myers edit script (common prefix, then
// common suffix, then the greedy search between them: furthest reach per
// diagonal, deletion wins ties, no move past either text's end, no edge
// pruning, every equal run followed fully), same hunks (3 context lines,
// runs at most 6 kept lines apart share a hunk), same header and same
// "%" marker for a line with no trailing newline.
//
// How it is faster: the reference keeps a linked list of path components
// per diagonal and allocates objects for every step. This module instead
// interns every distinct line to a small integer id (one Map pass, exact:
// an id stands for one line string plus whether it ends in "\n"), trims the
// common prefix/suffix on ids, and runs Myers's search over two Int32Array
// views with two small rows rolling through the depths and one flat trace
// kept for the backtrack. The winning path is rebuilt afterwards by
// walking the trace back with the same choice rule, so the script — and
// therefore the patch — is identical to the reference's.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * A text's lines as integer ids, plus the raw parts for output.
 * Line i is parts[i] with a trailing "\n" unless it is the last line and
 * the text does not end in one. Two lines share an id exactly when they
 * are the same code units, newline included, because the id packs the
 * part's interned id with that line's newline flag.
 */
function internLines(text, map) {
  if (text === '') return { parts: [''], count: 0, endsNL: false, ids: new Int32Array(0) };
  const parts = text.split('\n');
  const endsNL = text.charCodeAt(text.length - 1) === 10;
  const count = parts.length - (endsNL ? 1 : 0);
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const part = parts[i];
    let id = map.get(part);
    if (id === undefined) {
      id = map.size;
      map.set(part, id);
    }
    ids[i] = id * 2 + (i < count - 1 || endsNL ? 1 : 0);
  }
  return { parts, count, endsNL, ids };
}

/** A line as the patch writes it: op, the line, a newline, "%" if it had none. */
function written(op, part, hasNL) {
  return hasNL ? op + part + '\n' : op + part + '\n%\n';
}

/**
 * Myers's greedy search on the middle slices A (length n2) and B (length
 * m2), returning the edit runs [{kind, count}] in order. Two small rows
 * roll through the depths (prev/cur, indexed by OFF + k, filled with -1
 * so a diagonal outside the last depth's range reads as no path), and
 * every depth's row is also written into one flat trace (trace[d][k] at
 * d*d + (k+d), grown by doubling) for the backtrack. The search stops at
 * the first (d, k) in iteration order that consumes both slices, exactly
 * as the reference does, and the runs are rebuilt by backtracking the
 * trace with the same choice rule. The trace is write-only while the
 * search runs, so it needs no fill; the backtrack guards its two edge
 * reads instead.
 */
function myersRuns(A, B, n2, m2) {
  const maxD = n2 + m2;
  const OFF = maxD + 1;
  const W = 2 * maxD + 5;
  let prev = new Int32Array(W).fill(-1);
  let cur = new Int32Array(W).fill(-1);
  // The trace, grown by doubling its side; its layout never moves, so a
  // grown trace still holds every depth written so far.
  let trace = new Int32Array(512 * 512);
  let side = 512;

  // d = 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (A[x] === B[y] && x < n2) {
    x++;
    y++;
  }
  prev[OFF] = x;
  trace[0] = x;
  let dTerm = -1;
  let kTerm = 0;
  if (x === n2 && y === m2) {
    dTerm = 0;
  } else {
    outer: for (let d = 1; d <= maxD; d++) {
      if ((d + 1) * (d + 1) > trace.length) {
        const ns = side * 2;
        const nt = new Int32Array(ns * ns);
        nt.set(trace);
        trace = nt;
        side = ns;
      }
      const wb = d * d + d; // trace[d][k] at wb+k
      for (let k = -d, ci = OFF - d; k <= d; k += 2, ci += 2) {
        const xd = prev[ci - 1];
        const xi = prev[ci + 1];
        // Deletion from k-1 (one old line past it) when that line exists;
        // insertion from k+1 (one new line past it) when that line exists.
        // Either candidate is -1 when unavailable; the further into the
        // old text wins, the deletion when both reach the same point.
        let byDel = -1;
        let byIns = -1;
        if (xd !== -1 && xd < n2) byDel = xd + 1;
        if (xi !== -1 && xi - k <= m2) byIns = xi;
        if (byDel === -1 && byIns === -1) {
          cur[ci] = -1;
          trace[wb + k] = -1;
          continue;
        }
        let xx = byDel >= byIns ? byDel : byIns;
        let yy = xx - k;
        while (A[xx] === B[yy] && xx < n2) {
          xx++;
          yy++;
        }
        cur[ci] = xx;
        trace[wb + k] = xx;
        if (xx === n2 && yy === m2) {
          dTerm = d;
          kTerm = k;
          break outer;
        }
      }
      const t = prev;
      prev = cur;
      cur = t;
    }
  }
  if (dTerm === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack: from (dTerm, kTerm) at (n2, m2), each step re-derives the
  // edit the forward pass chose (same guards, same tie-break), then the
  // snake that followed it. Collected newest-first, then reversed. The
  // two edge diagonals of a depth have no source path, so they read -1
  // instead of the trace.
  const rev = [];
  let d = dTerm;
  let k = kTerm;
  x = n2;
  y = m2;
  while (d > 0) {
    const pb = (d - 1) * (d - 1) + (d - 1); // trace[d-1][j] at pb+j
    const xd = k > -d ? trace[pb + k - 1] : -1;
    const xi = k < d ? trace[pb + k + 1] : -1;
    let byDel = -1;
    let byIns = -1;
    if (xd !== -1 && xd < n2) byDel = xd + 1;
    if (xi !== -1 && xi - k <= m2) byIns = xi;
    let x0;
    let y0;
    let op;
    if (byDel >= byIns) {
      op = DELETE;
      x0 = xd + 1;
      y0 = x0 - k;
    } else {
      op = INSERT;
      x0 = xi;
      y0 = x0 - k;
    }
    const keep = x - x0;
    if (keep > 0) rev.push([KEEP, keep]);
    rev.push([op, 1]);
    if (op === DELETE) {
      x = x0 - 1;
      y = y0;
      k = k - 1;
    } else {
      x = x0;
      y = y0 - 1;
      k = k + 1;
    }
    d--;
  }
  if (x > 0) rev.push([KEEP, x]);

  // Reverse into forward order, merging runs of one kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const kind = rev[i][0];
    const count = rev[i][1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const a = internLines(input.old, map);
  const b = internLines(input.new, map);
  const n = a.count;
  const m = b.count;
  const aIds = a.ids;
  const bIds = b.ids;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  if (n2 > 0 || m2 > 0) {
    const mid = myersRuns(aIds.subarray(prefix, prefix + n2), bIds.subarray(prefix, prefix + m2), n2, m2);
    for (const r of mid) {
      const last = runs[runs.length - 1];
      if (last !== undefined && last[0] === r[0]) last[1] += r[1];
      else runs.push(r);
    }
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aParts = a.parts;
  const bParts = b.parts;
  const aEndsNL = a.endsNL;
  const bEndsNL = b.endsNL;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aParts[at], at < n - 1 || aEndsNL));
      for (let i = 0; i < c.dels; i++) {
        const li = c.o + i;
        out.push(written('-', aParts[li], li < n - 1 || aEndsNL));
      }
      for (let i = 0; i < c.ins; i++) {
        const li = c.p + i;
        out.push(written('+', bParts[li], li < m - 1 || bEndsNL));
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aParts[at], at < n - 1 || aEndsNL));
  }
  return out.join('');
}
