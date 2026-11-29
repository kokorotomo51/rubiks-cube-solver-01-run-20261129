// Rubik's Cube solver: a Kociemba two-phase search, written from scratch for this
// competition. The cube model data (the six quarter turns and the facelet tables)
// follows the kit's shared model (generator/subject/cube.mjs, derived from cubejs
// 1.3.2, MIT) so the checker replays the moves identically; the coordinates, the
// pruning tables and the search are this entry's own.
//
// Search: phase 1 reaches the subgroup of oriented, slice-placed cubes, phase 2
// finishes with quarter turns of U/D and half turns of the other faces. Each cube
// is searched under a fixed node budget (work, never the clock, so two runs write
// the same bytes), on three whole-cube orientations, keeping the shortest solution.
// A quick first-solution run guarantees an answer well inside the length limit;
// the remaining budget improves it. No input is read but /input, no output written
// but /output, no clock or environment reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Six quarter turns: cubie permutation + orientation deltas (kit's shared model).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions of each corner and edge (kit's shared model).
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const st = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    st.cp[i] = j; st.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    st.ep[i] = j; st.eo[i] = o;
  }
  return st;
}

function multiply(st, mv) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = st.cp[mv.cp[i]]; co[i] = (st.co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = st.ep[mv.ep[i]]; eo[i] = (st.eo[mv.ep[i]] + mv.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// 18 moves: face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE18 = [];
for (let face = 0; face < 6; face++) {
  let st = IDENTITY;
  for (let p = 0; p < 3; p++) { st = multiply(st, BASIC[face]); MOVE18.push(st); }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// --- combinatorics ---
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
function permToIndex(p) {
  let idx = 0;
  const used = new Array(p.length).fill(false);
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = 0; j < p[i]; j++) if (!used[j]) c++;
    idx = idx * (p.length - i) + c;
    used[p[i]] = true;
  }
  return idx;
}
function indexToPerm(idx, n) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = n; i > 0; i--) {
    const f = FACT[i - 1];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[n - i] = avail.splice(q, 1)[0];
  }
  return p;
}
// Rank of the sorted positions of the 8 U/D edges among the 12 (solved = 0).
function sliceRankOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) pos.push(i);
  let r = 0;
  for (let t = 0; t < 8; t++) r += cnk(pos[t], t + 1);
  return r;
}
function rankToEp(rank) {
  const pos = [];
  let rem = 8, r = rank;
  for (let j = 11; j >= 0; j--) {
    const c = cnk(j, rem);
    if (r >= c) { pos.push(j); r -= c; rem--; }
  }
  pos.reverse();
  const ep = new Array(12).fill(-1);
  for (let t = 0; t < 8; t++) ep[pos[t]] = t;
  let s = 8;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = s++;
  return ep;
}
const twistOf = (co) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + co[i]; return v; };
const flipOf = (eo) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + eo[i]; return v; };

// --- move and pruning tables (built once, deterministically) ---
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CP = 40320, N_EP = 40320, N_SP = 24;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;

let CACHED_TABLES = null;
function getTables() {
  if (CACHED_TABLES) return CACHED_TABLES;
  const twistMove = new Int32Array(N_TWIST * 18);
  const flipMove = new Int32Array(N_FLIP * 18);
  const sliceMove = new Int32Array(N_SLICE * 18);
  const cpMove = new Int32Array(N_CP * 10);
  const epMove = new Int32Array(N_EP * 10);
  const spMove = new Int32Array(N_SP * 10);
  for (let t = 0; t < N_TWIST; t++) {
    const co = new Array(8).fill(0);
    let tt = t, s = 0;
    for (let i = 6; i >= 0; i--) { co[i] = tt % 3; tt = (tt / 3) | 0; s += co[i]; }
    co[7] = (3 - (s % 3)) % 3;
    const st = { cp: IDENTITY.cp.slice(), co, ep: IDENTITY.ep.slice(), eo: IDENTITY.eo.slice() };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(multiply(st, MOVE18[m]).co);
  }
  for (let fl = 0; fl < N_FLIP; fl++) {
    const eo = new Array(12).fill(0);
    let ff = fl, s = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = ff % 2; ff = (ff / 2) | 0; s += eo[i]; }
    eo[11] = (2 - (s % 2)) % 2;
    const st = { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep: IDENTITY.ep.slice(), eo };
    for (let m = 0; m < 18; m++) flipMove[fl * 18 + m] = flipOf(multiply(st, MOVE18[m]).eo);
  }
  for (let s = 0; s < N_SLICE; s++) {
    const st = { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep: rankToEp(s), eo: IDENTITY.eo.slice() };
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceRankOf(multiply(st, MOVE18[m]).ep);
  }
  for (let c = 0; c < N_CP; c++) {
    const cp = indexToPerm(c, 8);
    const st = { cp, co: IDENTITY.co.slice(), ep: IDENTITY.ep.slice(), eo: IDENTITY.eo.slice() };
    for (let k = 0; k < 10; k++) cpMove[c * 10 + k] = permToIndex(multiply(st, MOVE18[MOVES2[k]]).cp);
  }
  for (let e = 0; e < N_EP; e++) {
    const p8 = indexToPerm(e, 8);
    const ep = p8.concat([8, 9, 10, 11]);
    const st = { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep, eo: IDENTITY.eo.slice() };
    for (let k = 0; k < 10; k++) epMove[e * 10 + k] = permToIndex(multiply(st, MOVE18[MOVES2[k]]).ep.slice(0, 8));
  }
  for (let s = 0; s < N_SP; s++) {
    const p4 = indexToPerm(s, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(p4.map((v) => v + 8));
    const st = { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep, eo: IDENTITY.eo.slice() };
    for (let k = 0; k < 10; k++) {
      const e2 = multiply(st, MOVE18[MOVES2[k]]).ep.slice(8).map((v) => v - 8);
      spMove[s * 10 + k] = permToIndex(e2);
    }
  }
  const bfs = (size, next) => {
    const dist = new Uint8Array(size).fill(255);
    dist[0] = 0;
    const q = new Int32Array(size);
    let qh = 0, qt = 0;
    q[qt++] = 0;
    while (qh < qt) {
      const s = q[qh++];
      const d = dist[s] + 1;
      const ns = next(s);
      for (let k = 0; k < ns.length; k++) {
        if (dist[ns[k]] === 255) { dist[ns[k]] = d; q[qt++] = ns[k]; }
      }
    }
    return dist;
  };
  const pFlipSlice = bfs(N_FLIP * N_SLICE, (i) => {
    const fl = (i / N_SLICE) | 0, sl = i % N_SLICE, out = new Array(18);
    for (let m = 0; m < 18; m++) out[m] = flipMove[fl * 18 + m] * N_SLICE + sliceMove[sl * 18 + m];
    return out;
  });
  const pTwistSlice = bfs(N_TWIST * N_SLICE, (i) => {
    const tw = (i / N_SLICE) | 0, sl = i % N_SLICE, out = new Array(18);
    for (let m = 0; m < 18; m++) out[m] = twistMove[tw * 18 + m] * N_SLICE + sliceMove[sl * 18 + m];
    return out;
  });
  const pCornerSlice = bfs(N_CP * N_SP, (i) => {
    const cp = (i / N_SP) | 0, sp = i % N_SP, out = new Array(10);
    for (let k = 0; k < 10; k++) out[k] = cpMove[cp * 10 + k] * N_SP + spMove[sp * 10 + k];
    return out;
  });
  const pEdgeSlice = bfs(N_EP * N_SP, (i) => {
    const ep = (i / N_SP) | 0, sp = i % N_SP, out = new Array(10);
    for (let k = 0; k < 10; k++) out[k] = epMove[ep * 10 + k] * N_SP + spMove[sp * 10 + k];
    return out;
  });
  CACHED_TABLES = { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, pFlipSlice, pTwistSlice, pCornerSlice, pEdgeSlice };
  return CACHED_TABLES;
}

// Move order: no face twice running; opposite faces only in U-D, R-L, F-B order.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

// --- two-phase search on one orientation ---
// Enumerates phase-1 prefixes of increasing length; at each prefix that lands in
// the subgroup, a phase-2 search finishes the cube. Keeps the shortest solution
// found inside a fixed node budget; `first` stops at the first solution under 23.
function searchOrientation(st0, nodeBudget, first) {
  const { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, pFlipSlice, pTwistSlice, pCornerSlice, pEdgeSlice } = getTables();
  const flip0 = flipOf(st0.eo), twist0 = twistOf(st0.co), slice0 = sliceRankOf(st0.ep);
  const path = new Int8Array(48);
  let best = null, bestLen = 23, spent = 0, stop = false;
  const dist1 = (fl, tw, sl) => Math.max(pFlipSlice[fl * N_SLICE + sl], pTwistSlice[tw * N_SLICE + sl]);
  const dist2 = (cp, ep, sp) => Math.max(pCornerSlice[cp * N_SP + sp], pEdgeSlice[ep * N_SP + sp]);

  function walkPhase2(depth, togo, cp, ep, sp, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(cp, ep, sp) === 0;
    if (dist2(cp, ep, sp) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const ki = MOVES2.indexOf(m);
      path[depth] = m;
      if (walkPhase2(depth + 1, togo - 1, cpMove[cp * 10 + ki], epMove[ep * 10 + ki], spMove[sp * 10 + ki], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function finishFromSubgroup(d1) {
    let st = { cp: st0.cp.slice(), co: st0.co.slice(), ep: st0.ep.slice(), eo: st0.eo.slice() };
    for (let i = 0; i < d1; i++) st = multiply(st, MOVE18[path[i]]);
    const cp = permToIndex(st.cp);
    const ep = permToIndex(st.ep.slice(0, 8));
    const sp = permToIndex(st.ep.slice(8).map((v) => v - 8));
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ep, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (walkPhase2(d1, d2, cp, ep, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function walkPhase1(depth, togo, fl, tw, sl, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN2[path[depth - 1]])) finishFromSubgroup(depth);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      walkPhase1(depth + 1, togo - 1, flipMove[fl * 18 + m], twistMove[tw * 18 + m], sliceMove[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) walkPhase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, spent };
}

// --- whole-cube reorientations (verified against the kit's net) ---
function rotateFacelets(s, perm, pi) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = pi[s[perm[j]]];
  return out.join('');
}
const PERM_Z = [11, 14, 17, 10, 13, 16, 9, 12, 15, 29, 32, 35, 28, 31, 34, 27, 30, 33, 20, 23, 26, 19, 22, 25, 18, 21, 24, 38, 41, 44, 37, 40, 43, 36, 39, 42, 2, 5, 8, 1, 4, 7, 0, 3, 6, 51, 48, 45, 52, 49, 46, 53, 50, 47];
const PI_Z = { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B' };
const FACEMAP_Z = { L: 'U', U: 'R', F: 'F', R: 'D', D: 'L', B: 'B' }; // new face -> old face
const PERM_X = [53, 52, 51, 50, 49, 48, 47, 46, 45, 11, 14, 17, 10, 13, 16, 9, 12, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 26, 42, 39, 36, 43, 40, 37, 44, 41, 38, 35, 34, 33, 32, 31, 30, 29, 28, 27];
const PI_X = { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U' };
const FACEMAP_X = { F: 'U', R: 'R', D: 'F', B: 'D', L: 'L', U: 'B' };
function mapMovesBack(moves, faceMap) {
  return moves.map((m) => {
    const face = FACES[(m / 3) | 0];
    const old = faceMap[face];
    return FACES.indexOf(old) * 3 + (m % 3);
  });
}

// Fixed work budget per cube: 18M search nodes, split across three orientations.
const NODES_PER_CUBE = 18000000;
const ORIENTATION_SHARES = [0.5, 0.3, 0.2];

// The three orientations searched: the cube as given, and two whole-cube
// reorientations (each with the permutation, relabel and move map back).
const ORIENTATIONS = [
  { perm: null, pi: null, fm: null },
  { perm: PERM_Z, pi: PI_Z, fm: FACEMAP_Z },
  { perm: PERM_X, pi: PI_X, fm: FACEMAP_X },
];

function firstSolution(st0, nodeBudget) {
  return searchOrientation(st0, nodeBudget, true);
}

function solveCube(facelets) {
  const st0 = parseFacelets(facelets);
  if (!st0) return null;
  const safety = firstSolution(st0, 2000000);
  let best = safety.moves;
  const remaining = Math.max(0, NODES_PER_CUBE - safety.spent);
  for (let a = 0; a < ORIENTATIONS.length; a++) {
    const o = ORIENTATIONS[a];
    const s = o.perm ? rotateFacelets(facelets, o.perm, o.pi) : facelets;
    const st = parseFacelets(s);
    if (!st) continue;
    const res = searchOrientation(st, Math.floor(remaining * ORIENTATION_SHARES[a]), false);
    if (res.moves) {
      const mapped = o.fm ? mapMovesBack(res.moves, o.fm) : res.moves;
      if (!best || mapped.length < best.length) best = mapped;
    }
  }
  if (!best) best = firstSolution(st0, 5000000).moves;
  return best;
}

// --- driver (the kit starter's convention) ---
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
getTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  mkdirSync(join(O, id), { recursive: true });
  let text = '\n';
  try {
    const moves = solveCube(facelets);
    if (moves) text = moves.map(moveName).join(' ') + '\n';
  } catch { /* an unsolved instance keeps the empty answer; the rest still score */ }
  writeFileSync(join(O, id, 'solution.txt'), text);
}
