// Fast drop-in for makefun-diff 1.0.0: run(input) returns exactly makefun-diff's patch
// of { old, new } as one JSON string, but much faster. Same rule, same output:
// lines cut after every '\n' ('\r' is part of its line, a last line with no '\n' is a
// line too); common prefix kept, then common suffix of what is left; between them
// Myers's greedy search which keeps on each diagonal the path reaching furthest into
// the old text and, when a deletion and an insertion reach the same point, takes the
// deletion's, never moves past either text's end, prunes no edge diagonal, and follows
// every run of lines equal in both as far as it goes; the first path to reach both
// ends is the script. The patch is makefun-diff/1 with hunks of 3 kept lines of
// context, deletions before insertions in each change run, and '%' after a line that
// ends its text with no newline. Identical texts are the first line alone.
//
// How it is faster: lines are interned to small integers once (one shared map for
// both texts), so every comparison in the search is an integer compare; the middle
// is split at certified anchors -- runs of at least 8 lines, consecutive in both
// texts, each occurring exactly once in each text -- which no shortest path can
// skip, so each gap between anchors is a small independent subproblem; each gap is
// solved by the exact search, whose furthest-x frontier lives in flat Int32Array
// rows (one row per edit depth, indexed by diagonal) and whose script is recovered
// by walking those rows back from the end, re-applying the same deletion-wins
// tie-break at each step; the patch is built from a few large joins over the line
// arrays instead of one string per line.

/** Split a text into its lines, each keeping its '\n' except possibly the last. */
function splitLines(text) {
  const out = [];
  let s = 0;
  for (;;) {
    const i = text.indexOf('\n', s);
    if (i === -1) break;
    out.push(text.slice(s, i + 1));
    s = i + 1;
  }
  if (s < text.length) out.push(text.slice(s));
  return out;
}

const KEEP = 0;
const DEL = 1;
const INS = 2;

/**
 * The edit script of the middle lines (as integer ids) as runs: two parallel
 * arrays, kinds[i] in {KEEP, DEL, INS} and counts[i], in order. This is Myers's
 * greedy search exactly as makefun-diff runs it, with the furthest-x frontier
 * stored per depth and the script recovered by backtracking.
 *
 * rows[d] holds, at index j = k + d, the furthest old position (oldPos, last
 * consumed old line, -1 for none, -2 for no path) on diagonal k after d edits
 * and the snake that follows. The neighbours of j in the previous row are j - 2
 * (the deletion's diagonal) and j (the insertion's).
 */

/**
 * The middle's edit script, split at certified anchors. An anchor is a run of
 * at least 8 lines that are consecutive in both texts (a[i+t] == b[j+t]) and
 * each occur exactly once in each middle text. No shortest path can skip such
 * a run: its lines can only match their one partners, so skipping the run
 * costs two edits per line and gains none, and the gaps between anchors are
 * independent subproblems solved by the exact search on their own. The anchors
 * are taken from the longest increasing subsequence of the unique-line chain,
 * so they never cross: a moved block can make the raw chain run backwards in
 * the new text, and only an increasing chain can be kept whole. With no anchor
 * the whole middle is one gap, exactly as without splitting.
 */
function myersRunsAnchored(A, B, n, m, countA, countB) {
  const kinds = [];
  const counts = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const t = kinds.length - 1;
    if (t >= 0 && kinds[t] === kind) counts[t] += count;
    else { kinds.push(kind); counts.push(count); }
  };
  const addGap = (a0, a1, b0, b1) => {
    if (a1 <= a0 && b1 <= b0) return;
    const r = myersRuns(A.subarray(a0, a1), B.subarray(b0, b1), a1 - a0, b1 - b0);
    for (let i = 0; i < r.kinds.length; i++) pushRun(r.kinds[i], r.counts[i]);
  };
  // The chain of lines unique in both texts, in old order, with their new index.
  const posB = new Int32Array(countB.length).fill(-1);
  for (let j = 0; j < m; j++) if (countB[B[j]] === 1) posB[B[j]] = j;
  const chainI = [];
  const chainJ = [];
  for (let i = 0; i < n; i++) {
    const id = A[i];
    if (countA[id] === 1 && countB[id] === 1 && posB[id] >= 0) {
      chainI.push(i);
      chainJ.push(posB[id]);
    }
  }
  // Longest increasing subsequence of the new indexes (patience sorting).
  const cLen = chainI.length;
  const prev = new Int32Array(cLen).fill(-1);
  const tails = [];
  const tailElem = [];
  for (let idx = 0; idx < cLen; idx++) {
    const b = chainJ[idx];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < b) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[idx] = tailElem[lo - 1];
    if (lo === tails.length) { tails.push(b); tailElem.push(idx); }
    else { tails[lo] = b; tailElem[lo] = idx; }
  }
  // The increasing chain, nearest first.
  const lisI = [];
  const lisJ = [];
  let cur = tails.length > 0 ? tailElem[tails.length - 1] : -1;
  while (cur >= 0) {
    lisI.push(chainI[cur]);
    lisJ.push(chainJ[cur]);
    cur = prev[cur];
  }
  lisI.reverse();
  lisJ.reverse();
  // Split at runs of at least 8 consecutive matches in the increasing chain.
  let a0 = 0;
  let b0 = 0;
  let k = 0;
  const L = lisI.length;
  while (k < L) {
    let e = k + 1;
    while (e < L && lisI[e] === lisI[e - 1] + 1 && lisJ[e] === lisJ[e - 1] + 1) e++;
    const len = e - k;
    if (len >= 8) {
      addGap(a0, lisI[k], b0, lisJ[k]);
      pushRun(KEEP, len);
      a0 = lisI[k] + len;
      b0 = lisJ[k] + len;
    }
    k = e;
  }
  addGap(a0, n, b0, m);
  return { kinds, counts };
}

function myersRuns(A, B, n, m) {
  const rows = [];
  let D = -1;
  {
    let x = -1;
    let y = -1;
    while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
    const row0 = new Int32Array(1);
    row0[0] = x;
    rows.push(row0);
    if (x + 1 >= n && y + 1 >= m) D = 0;
  }
  // The search can only finish on diagonal n - m, at old position n - 1.
  const kFinal = n - m;
  for (let d = 1; D < 0; d++) {
    const row = new Int32Array(2 * d + 1);
    const prev = rows[d - 1];
    // k = -d: only an insertion can reach it, from the previous row's j = 0.
    {
      const add = prev[0];
      if (add !== -2 && add + d < m) {
        let x = add;
        let y = x + d;
        while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
        row[0] = x;
        if (-d === kFinal && x === n - 1) { D = d; rows.push(row); break; }
      } else row[0] = -2;
    }
    // Interior diagonals: both neighbours are in range of the previous row.
    let done = false;
    for (let j = 2; j <= 2 * d - 2; j += 2) {
      const k = j - d;
      const rem = prev[j - 2];
      const add = prev[j];
      const canRemove = rem !== -2 && rem + 1 < n;
      const canAdd = add !== -2 && add - k < m;
      if (!canRemove && !canAdd) { row[j] = -2; continue; }
      // Deletion wins the tie, exactly as makefun-diff chooses it.
      const byDel = canRemove ? rem + 1 : -2;
      const byIns = canAdd ? add : -2;
      let x = byDel >= byIns ? rem + 1 : add;
      let y = x - k;
      while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
      row[j] = x;
      if (k === kFinal && x === n - 1) { D = d; done = true; break; }
    }
    if (done) { rows.push(row); break; }
    // k = d: only a deletion can reach it, from the previous row's j = 2d - 2.
    {
      const rem = prev[2 * d - 2];
      if (rem !== -2 && rem + 1 < n) {
        let x = rem + 1;
        let y = x - d;
        while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
        row[2 * d] = x;
        if (d === kFinal && x === n - 1) D = d;
      } else row[2 * d] = -2;
    }
    rows.push(row);
  }

  // Walk the rows back from the end (x = n - 1, y = m - 1, k = n - m), re-applying
  // the same choice at each step, and collect the runs in reverse.
  const rk = [];
  const rc = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const t = rk.length - 1;
    if (t >= 0 && rk[t] === kind) rc[t] += count;
    else { rk.push(kind); rc.push(count); }
  };
  let x = n - 1;
  let y = m - 1;
  let k = n - m;
  let d = D;
  while (d > 0) {
    const prev = rows[d - 1];
    const j = k + d;
    // Neighbours in the previous row: j - 2 (deletion) and j (insertion). At the
    // edges one of them is out of range and reads as no path.
    const rem = j - 2 >= 0 ? prev[j - 2] : -2;
    const add = j <= 2 * d - 2 ? prev[j] : -2;
    const canRemove = rem !== -2 && rem + 1 < n;
    const canAdd = add !== -2 && add - k < m;
    const byDel = canRemove ? rem + 1 : -2;
    const byIns = canAdd ? add : -2;
    const isDel = byDel >= byIns;
    // The step's point, before the snake that follows it.
    const sx = isDel ? rem + 1 : add;
    const sy = sx - k;
    push(KEEP, x - sx);
    if (isDel) {
      push(DEL, 1);
      x = rem;
      y = sy;
      k = k - 1;
    } else {
      push(INS, 1);
      x = add;
      y = add - (k + 1);
      k = k + 1;
    }
    d--;
  }
  push(KEEP, x + 1);
  // Reverse into forward order.
  const kinds = new Array(rk.length);
  const counts = new Array(rc.length);
  for (let i = 0, j = rk.length - 1; i < rk.length; i++, j--) {
    kinds[i] = rk[j];
    counts[i] = rc[j];
  }
  return { kinds, counts };
}

/** One hunk line's worth of patch text for a run of lines from one array. */
function emitLines(out, op, lines, from, to) {
  // Every line but possibly the text's last ends in '\n', so joining the slice
  // with the op between lines writes each line with its op in front.
  if (to - from <= 0) return;
  const last = lines[to - 1];
  if (last.endsWith('\n')) {
    out.push(op + lines.slice(from, to).join(op));
  } else {
    out.push(op + lines.slice(from, to).join(op) + '\n%\n');
  }
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;

  // Intern the middle lines to integers, one shared map for both texts, and count
  // how often each id occurs in each text (for the anchor test below).
  const A = new Int32Array(nMid);
  const B = new Int32Array(mMid);
  const ids = new Map();
  let next = 0;
  for (let i = 0; i < nMid; i++) {
    const line = a[prefix + i];
    let id = ids.get(line);
    if (id === undefined) { id = next++; ids.set(line, id); }
    A[i] = id;
  }
  for (let j = 0; j < mMid; j++) {
    const line = b[prefix + j];
    let id = ids.get(line);
    if (id === undefined) { id = next++; ids.set(line, id); }
    B[j] = id;
  }
  const countA = new Int32Array(next);
  const countB = new Int32Array(next);
  for (let i = 0; i < nMid; i++) countA[A[i]]++;
  for (let j = 0; j < mMid; j++) countB[B[j]]++;

  const mid = myersRunsAnchored(A, B, nMid, mMid, countA, countB);

  // The full run list: prefix keep, the middle runs, suffix keep, merged.
  const kinds = [];
  const counts = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const t = kinds.length - 1;
    if (t >= 0 && kinds[t] === kind) counts[t] += count;
    else { kinds.push(kind); counts.push(count); }
  };
  pushRun(KEEP, prefix);
  for (let i = 0; i < mid.kinds.length; i++) pushRun(mid.kinds[i], mid.counts[i]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const count = counts[i];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      emitLines(out, '=', a, at, c.o);
      emitLines(out, '-', a, c.o, c.o + c.dels);
      emitLines(out, '+', b, c.p, c.p + c.ins);
      at = c.o + c.dels;
    }
    emitLines(out, '=', a, at, oldEnd);
  }
  return out.join('');
}
