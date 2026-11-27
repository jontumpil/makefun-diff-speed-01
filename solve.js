// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly the
// patch makefun-diff returns for { old, new }, byte for byte, in less CPU.
//
// How it stays identical: the patch is a pure function of one edit script —
// the one make.fun's rule picks. That rule is: trim the common prefix of
// lines, then the common suffix of the rest; between them run Myers's greedy
// search, keeping on each diagonal the path that reaches furthest into the
// old text, preferring the deletion when a deletion and an insertion reach
// the same point, never moving past either text's end and never pruning an
// edge diagonal, following every run of equal lines to its end; the first
// path to reach both ends wins. This module runs that same search and makes
// the same choices at every step; it just carries the search in typed arrays
// instead of linked path objects.
//
// The speed work:
//   - lines are interned to integer ids once per case (one Map), so every
//     comparison in the search is an integer comparison;
//   - the frontier is one Int32Array per edit count d (the furthest old
//     position per diagonal), no per-cell objects or linked lists;
//   - the winning script is recovered by walking the stored frontier rows
//     back from the end, re-making the search's own choice at each step from
//     the same two candidate values the forward pass compared;
//   - the patch is then formatted by the same hunk rule (3 context lines,
//     change runs at most 6 kept lines apart share a hunk, deletions before
//     insertions, a "%" line after a line that ends its text with no "\n").

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** Map every line of both texts to a small integer id, shared across the pair. */
function internPair(aLines, bLines) {
  const map = new Map();
  const put = (lines) => {
    const ids = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i];
      let id = map.get(s);
      if (id === undefined) {
        id = map.size;
        map.set(s, id);
      }
      ids[i] = id;
    }
    return ids;
  };
  return [put(aLines), put(bLines)];
}

const UNREACHED = -2147483648; // a diagonal no path reached at this d (real positions are >= -1)

/**
 * The runs of the edit script of id-array a into id-array b: [kind, count]
 * pairs in order, by the search described in the header.
 */
function editRuns(a, b) {
  const oldLen = a.length;
  const newLen = b.length;
  if (oldLen === 0) return newLen === 0 ? [] : [[INSERT, newLen]];
  if (newLen === 0) return [[DELETE, oldLen]];

  // Forward pass: rows[d][k + d] is the furthest old position a path of d
  // edits reaches on diagonal k, after its run of equal lines.
  const rows = [];
  const row0 = new Int32Array(1);
  let x = -1;
  let y = -1;
  while (x + 1 < oldLen && y + 1 < newLen && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  row0[0] = x;
  rows.push(row0);
  if (x + 1 >= oldLen && y + 1 >= newLen) return x >= 0 ? [[KEEP, x + 1]] : [];

  let found = -1;
  for (let d = 1; d <= oldLen + newLen; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      const vDel = k - 1 >= 1 - d && k - 1 <= d - 1 ? prev[k - 1 + d - 1] : UNREACHED;
      const vIns = k + 1 >= 1 - d && k + 1 <= d - 1 ? prev[k + 1 + d - 1] : UNREACHED;
      const canRemove = vDel !== UNREACHED && vDel + 1 < oldLen;
      const canAdd = vIns !== UNREACHED && vIns - k < newLen;
      if (!canRemove && !canAdd) {
        cur[k + d] = UNREACHED;
        continue;
      }
      // The candidate further into the old text; the deletion on a tie.
      const byDeletion = canRemove ? vDel + 1 : -2;
      const byInsertion = canAdd ? vIns : -2;
      let nx = byDeletion >= byInsertion ? byDeletion : byInsertion;
      let ny = nx - k;
      while (nx + 1 < oldLen && ny + 1 < newLen && a[nx + 1] === b[ny + 1]) {
        nx++;
        ny++;
      }
      cur[k + d] = nx;
      if (nx + 1 >= oldLen && ny + 1 >= newLen) {
        found = d;
        break;
      }
    }
    rows.push(cur);
    if (found >= 0) break;
  }
  if (found < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the frontier back from the end of both texts. At each d the choice
  // between the deletion from diagonal k - 1 and the insertion from k + 1 is
  // re-made from row d - 1 with the forward pass's own comparison, so the
  // script recovered is the very path the search took.
  const reversed = [];
  let cx = oldLen - 1;
  let cy = newLen - 1;
  for (let d = found; d >= 1; d--) {
    const k = cx - cy;
    const prev = rows[d - 1];
    const vDel = k - 1 >= 1 - d && k - 1 <= d - 1 ? prev[k - 1 + d - 1] : UNREACHED;
    const vIns = k + 1 >= 1 - d && k + 1 <= d - 1 ? prev[k + 1 + d - 1] : UNREACHED;
    const canRemove = vDel !== UNREACHED && vDel + 1 < oldLen;
    const canAdd = vIns !== UNREACHED && vIns - k < newLen;
    const byDeletion = canRemove ? vDel + 1 : -2;
    const byInsertion = canAdd ? vIns : -2;
    let preX;
    let preK;
    let kind;
    if (byDeletion >= byInsertion) {
      preX = byDeletion;
      preK = k - 1;
      kind = DELETE;
    } else {
      preX = byInsertion;
      preK = k + 1;
      kind = INSERT;
    }
    const snake = cx - preX;
    if (snake > 0) reversed.push([KEEP, snake]);
    reversed.push([kind, 1]);
    cx = prev[preK + d - 1];
    cy = cx - preK;
  }
  if (cx >= 0) reversed.push([KEEP, cx + 1]);
  reversed.reverse();
  return reversed;
}

/** A line as the patch writes it: its op, the line, and a "%" line after one that had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff's patch of input.old into input.new, computed the fast way. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const n = aLines.length;
  const m = bLines.length;
  const [a, b] = internPair(aLines, bLines);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix))) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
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
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}
