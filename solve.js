// Myers Sprint: a fast drop-in for makefun-diff 1.0.0.
//
// Own implementation, written from the published rule (common prefix, then
// common suffix, then Myers's greedy search with the deletion tie-break, no
// edge pruning, snake after every step; patch with 3 lines of context, runs
// at most 6 kept lines apart sharing a hunk, deletions before insertions,
// "%" after a line with no trailing newline).
//
// Speed comes from representation, not from a different algorithm:
//  - the trimmed middle's lines are interned to small integers once, so every
//    comparison in the search is an int comparison on typed arrays;
//  - the search keeps one Int32Array of furthest-x per diagonal per edit
//    distance (a snapshot per d), instead of one heap object per path;
//  - the edit script is recovered by walking those snapshots backwards;
//  - the patch is rendered straight from the runs into one joined string.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = new Array(parts.length);
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
}

/**
 * The edit runs of the trimmed middle (integer line ids), as [kind, count]
 * pairs in order. Forward Myers with per-d snapshots, then a backwards walk.
 *
 * Snapshots store x+1, so 0 means "no path reaches this diagonal" and no
 * per-row fill is needed: a fresh Int32Array is already all zeros.
 */
function editRuns(A, N, B, M) {
  if (N === 0) return M === 0 ? [] : [[INSERT, M]];
  if (M === 0) return [[DELETE, N]];

  // snaps[d] is an Int32Array of length 2d+1; entry k+d holds the furthest
  // old lines consumed on diagonal k after d edits and its snake, plus one.
  const snaps = [];
  let prev = new Int32Array(1);
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  prev[0] = x + 1;
  snaps.push(prev);
  let D = 0;
  if (x < N || x < M) {
    let done = false;
    for (let d = 1; d <= N + M && !done; d++) {
      const cur = new Int32Array(2 * d + 1);
      const plen = prev.length;
      const lim = 2 * d;
      for (let idx = 0, k = -d; idx <= lim; idx += 2, k += 2) {
        // Deletion: from diagonal k-1 (prev index idx-2), one old line past it.
        // Stored value v is x_prev+1, so the deletion's pre-snake x is v.
        let xDel = -1;
        if (idx >= 2) {
          const v = prev[idx - 2];
          if (v !== 0 && v - 1 < N) xDel = v;
        }
        // Insertion: from diagonal k+1 (prev index idx), same old position.
        let xIns = -1;
        if (idx < plen) {
          const v = prev[idx];
          if (v !== 0 && v - k - 2 < M) xIns = v - 1;
        }
        if (xDel < 0 && xIns < 0) continue;
        // Further into the old text wins; a tie goes to the deletion.
        const x0 = xDel >= xIns ? xDel : xIns;
        let y = x0 - k;
        let xx = x0;
        const ub = N < M + k ? N : M + k;
        while (xx < ub && A[xx] === B[y]) { xx++; y++; }
        cur[idx] = xx + 1;
        if (xx >= N && y >= M) { D = d; done = true; break; }
      }
      snaps.push(cur);
      prev = cur;
    }
    if (!done) throw new Error('myers: search ended without reaching both ends');
  }

  // Walk back from (D, k_D). At each step the pre-snake point is the larger
  // of the two candidates (deletion on a tie); the snake is re-run from it
  // and must land exactly on the recorded point, else the other candidate
  // is tried. Segments are collected end-first, then reversed and merged.
  const segs = [];
  let cx = N;
  let ck = N - M;
  for (let d = D; d >= 1; d--) {
    const prevSnap = snaps[d - 1];
    const plen = prevSnap.length;
    const k = ck;
    // Candidate pre-snake x values (and which edit each implies); stored
    // values are x_prev+1, so a deletion's pre-snake x is v and an
    // insertion's is v-1.
    let xDel = -1;
    const di = k - 1 + (d - 1);
    if (di >= 0 && di < plen) {
      const v = prevSnap[di];
      if (v !== 0 && v - 1 < N) xDel = v;
    }
    let xIns = -1;
    const ii = k + 1 + (d - 1);
    if (ii >= 0 && ii < plen) {
      const v = prevSnap[ii];
      if (v !== 0 && v - k - 2 < M) xIns = v - 1;
    }
    // Try the forward winner first, then the other candidate.
    const order = xDel >= xIns
      ? [[xDel, DELETE], [xIns, INSERT]]
      : [[xIns, INSERT], [xDel, DELETE]];
    let picked = null;
    for (const [x0, kind] of order) {
      if (x0 < 0) continue;
      let y = x0 - k;
      let xx = x0;
      while (xx < N && y < M && A[xx] === B[y]) { xx++; y++; }
      if (xx === cx) { picked = [x0, kind, xx - x0]; break; }
    }
    if (picked === null) throw new Error('myers: backtrack found no predecessor');
    const [x0, kind, snake] = picked;
    if (snake > 0) segs.push([KEEP, snake]);
    segs.push([kind, 1]);
    cx = kind === DELETE ? x0 - 1 : x0;
    ck = kind === DELETE ? k - 1 : k + 1;
  }
  // The d=0 snake from the start.
  if (cx > 0) segs.push([KEEP, cx]);

  segs.reverse();
  const runs = [];
  for (const [kind, count] of segs) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: op, the line, a newline, "%" alone when it had none. */
function written(op, line, out) {
  if (line.charCodeAt(line.length - 1) === 10) out.push(op + line);
  else out.push(op + line + '\n%\n');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  // Intern the trimmed middle's lines to integer ids.
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;
  const ids = new Map();
  let nextId = 0;
  const A = new Int32Array(n2);
  for (let i = 0; i < n2; i++) {
    const line = a[prefix + i];
    let id = ids.get(line);
    if (id === undefined) { id = nextId++; ids.set(line, id); }
    A[i] = id;
  }
  const B = new Int32Array(m2);
  for (let j = 0; j < m2; j++) {
    const line = b[prefix + j];
    let id = ids.get(line);
    if (id === undefined) { id = nextId++; ids.set(line, id); }
    B[j] = id;
  }

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of editRuns(A, n2, B, m2)) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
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
      for (; at < c.o; at++) written('=', a[at], out);
      for (let i = 0; i < c.dels; i++) written('-', a[c.o + i], out);
      for (let i = 0; i < c.ins; i++) written('+', b[c.p + i], out);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written('=', a[at], out);
  }
  return out.join('');
}
