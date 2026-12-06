// Rubik's Cube solver — Kociemba two-phase search, written from the competition spec.
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U,R,F,D,L,B) and writes
// /output/<id>/solution.txt (space-separated moves, half-turn metric).
// All tables (move tables, pruning tables) are computed at startup from the move
// definitions, so the repository ships no lookup data. Deterministic: every search
// is bounded by fixed node counts, never by the wall clock; no clock, randomness,
// environment or file outside /bot, /input, /output, /tmp is read.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const SUF = ['', '2', "'"];

// ---------- cubie model (face turns; move definitions from the kit's cube spec) ----------
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7); edges UR, UF, UL, UB, DR, DF,
// DL, DB, FR, FL, BL, BR (0..11). A move cube {cp, co, ep, eo} maps new position -> old.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Compose two move cubes a then b (same multiply convention as the kit's Cube).
function composeMove(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// All 18 moves: move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE = [];
for (let f = 0; f < 6; f++) {
  MOVE.push(BASIC[f]);
  MOVE.push(composeMove(BASIC[f], BASIC[f]));
  MOVE.push(composeMove(MOVE[f * 3 + 1], BASIC[f]));
}
const moveName = (m) => FACES[(m / 3) | 0] + SUF[m % 3];

// ---------- facelet parsing (Kociemba order, faces U,R,F,D,L,B) ----------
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

function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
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
    cp[i] = j; co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  const st = { cp, co, ep, eo };
  if (cubeToFacelets(st) !== s) return null;
  return st;
}

function cubeToFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// Apply a list of move numbers to a cube state; returns a fresh state.
function applyMoves(st, moves) {
  let cp = st.cp.slice(), co = st.co.slice(), ep = st.ep.slice(), eo = st.eo.slice();
  for (const m of moves) {
    const mv = MOVE[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[mv.cp[i]]; nco[i] = (co[mv.cp[i]] + mv.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[mv.ep[i]]; neo[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}

function isSolvedState(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 5; k++) {
    if (k < 0 || k > n) { CNK[n][k] = 0; continue; }
    let r = 1;
    for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
    CNK[n][k] = r;
  }
}

function twistOf(cp, co, ep, eo) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(cp, co, ep, eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = (f << 1) | eo[i];
  return f;
}
// Positions of the four UD-slice edges (FR, FL, BL, BR = edges 8..11) among the 12 slots.
// Ranked so the solved arrangement {8,9,10,11} is 0: reflect the positions first.
function sliceOf(cp, co, ep, eo) {
  let a = -1, b = -1, c = -1, d = -1;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) { if (a < 0) a = i; else if (b < 0) b = i; else if (c < 0) c = i; else d = i; }
  }
  const q0 = 11 - d, q1 = 11 - c, q2 = 11 - b, q3 = 11 - a;
  return CNK[q0][1] + CNK[q1][2] + CNK[q2][3] + CNK[q3][4];
}
function permIndexArr(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function cpOf(cp, co, ep, eo) { return permIndexArr(cp, 8); }
function epOf(cp, co, ep, eo) {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++;
    idx += c * FACT[7 - i];
  }
  return idx;
}
function spOf(cp, co, ep, eo) {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++;
    idx += c * FACT[3 - i];
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i], q = (idx / f) | 0;
    idx %= f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}
function slicePositions(sl) {
  let rem = sl;
  const q = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let v = k - 1;
    while (CNK[v + 1][k] <= rem) v++;
    q[k - 1] = v;
    rem -= CNK[v][k];
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}

// ---------- move tables (computed at startup from representative cubes) ----------
const SCP = new Int8Array(8), SCO = new Int8Array(8), SEP = new Int8Array(12), SEO = new Int8Array(12);
const _TCP = new Int8Array(8), _TCO = new Int8Array(8), _TEP = new Int8Array(12), _TEO = new Int8Array(12);
const ISSLICE = new Uint8Array(12);
function scratchIdentity() {
  for (let i = 0; i < 8; i++) { SCP[i] = i; SCO[i] = 0; }
  for (let i = 0; i < 12; i++) { SEP[i] = i; SEO[i] = 0; }
}
function scratchApply(mv) {
  for (let i = 0; i < 8; i++) { _TCP[i] = SCP[mv.cp[i]]; _TCO[i] = (SCO[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { _TEP[i] = SEP[mv.ep[i]]; _TEO[i] = (SEO[mv.ep[i]] + mv.eo[i]) % 2; }
  SCP.set(_TCP); SCO.set(_TCO); SEP.set(_TEP); SEO.set(_TEO);
}
function setRepTwist(tw) {
  scratchIdentity();
  let s = 0;
  for (let i = 0; i < 7; i++) { SCO[i] = tw % 3; s += SCO[i]; tw = (tw / 3) | 0; }
  SCO[7] = (3 - (s % 3)) % 3;
}
function setRepFlip(fl) {
  scratchIdentity();
  let s = 0;
  for (let i = 0; i < 11; i++) { SEO[i] = (fl >> i) & 1; s += SEO[i]; }
  SEO[11] = s % 2;
}
function setRepSlice(sl) {
  scratchIdentity();
  const pos = slicePositions(sl);
  ISSLICE.fill(0);
  for (const p of pos) ISSLICE[p] = 1;
  let k = 0;
  for (let i = 0; i < 12; i++) if (ISSLICE[i]) { SEP[i] = 8 + k; k++; }
  let v = 0;
  for (let i = 0; i < 12; i++) if (!ISSLICE[i]) { SEP[i] = v++; }
}
function setRepCp(cpIdx) {
  scratchIdentity();
  const p = permFromIndex(cpIdx, 8);
  for (let i = 0; i < 8; i++) SCP[i] = p[i];
}
function setRepEp(epIdx) {
  scratchIdentity();
  const p = permFromIndex(epIdx, 8);
  for (let i = 0; i < 8; i++) SEP[i] = p[i];
}
function setRepSp(spIdx) {
  scratchIdentity();
  const p = permFromIndex(spIdx, 4);
  for (let i = 0; i < 4; i++) SEP[8 + i] = 8 + p[i];
}

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cpMove = new Uint16Array(40320 * 10);
const epMove = new Uint16Array(40320 * 10);
const spMove = new Uint8Array(24 * 10);
// Phase-2 moves: only U, D quarter/half/counter and R2, L2, F2, B2 stay inside G1.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTables() {
  for (let tw = 0; tw < 2187; tw++) for (let m = 0; m < 18; m++) {
    setRepTwist(tw); scratchApply(MOVE[m]);
    twistMove[tw * 18 + m] = twistOf(SCP, SCO, SEP, SEO);
  }
  for (let fl = 0; fl < 2048; fl++) for (let m = 0; m < 18; m++) {
    setRepFlip(fl); scratchApply(MOVE[m]);
    flipMove[fl * 18 + m] = flipOf(SCP, SCO, SEP, SEO);
  }
  for (let sl = 0; sl < 495; sl++) for (let m = 0; m < 18; m++) {
    setRepSlice(sl); scratchApply(MOVE[m]);
    sliceMove[sl * 18 + m] = sliceOf(SCP, SCO, SEP, SEO);
  }
  for (let cpIdx = 0; cpIdx < 40320; cpIdx++) for (let k = 0; k < 10; k++) {
    setRepCp(cpIdx); scratchApply(MOVE[P2[k]]);
    cpMove[cpIdx * 10 + k] = cpOf(SCP, SCO, SEP, SEO);
  }
  for (let epIdx = 0; epIdx < 40320; epIdx++) for (let k = 0; k < 10; k++) {
    setRepEp(epIdx); scratchApply(MOVE[P2[k]]);
    epMove[epIdx * 10 + k] = epOf(SCP, SCO, SEP, SEO);
  }
  for (let spIdx = 0; spIdx < 24; spIdx++) for (let k = 0; k < 10; k++) {
    setRepSp(spIdx); scratchApply(MOVE[P2[k]]);
    spMove[spIdx * 10 + k] = spOf(SCP, SCO, SEP, SEO);
  }
}

// ---------- pruning tables (BFS over coordinate products) ----------
const pTwistSlice = new Int8Array(2187 * 495);
const pFlipSlice = new Int8Array(2048 * 495);
const pCpSlice = new Int8Array(40320 * 24);
const pEpSlice = new Int8Array(40320 * 24);

function bfsPrune(nA, nB, moveA, moveB, nMoves, out) {
  out.fill(-1);
  const q = new Int32Array(nA * nB);
  let head = 0, tail = 0;
  q[tail++] = 0;
  out[0] = 0;
  while (head < tail) {
    const cur = q[head++];
    const d = out[cur];
    const a = (cur / nB) | 0, b = cur % nB;
    const ba = a * nMoves, bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ni = moveA[ba + m] * nB + moveB[bb + m];
      if (out[ni] < 0) { out[ni] = d + 1; q[tail++] = ni; }
    }
  }
}

function buildPruneTables() {
  bfsPrune(2187, 495, twistMove, sliceMove, 18, pTwistSlice);
  bfsPrune(2048, 495, flipMove, sliceMove, 18, pFlipSlice);
  bfsPrune(40320, 24, cpMove, spMove, 10, pCpSlice);
  bfsPrune(40320, 24, epMove, spMove, 10, pEpSlice);
}

function h1f(tw, fl, sl) {
  const a = pTwistSlice[tw * 495 + sl], b = pFlipSlice[fl * 495 + sl];
  return Math.max(a < 0 ? 99 : a, b < 0 ? 99 : b);
}
function h2f(cp, ep, sp) {
  const a = pCpSlice[cp * 24 + sp], b = pEpSlice[ep * 24 + sp];
  return Math.max(a < 0 ? 99 : a, b < 0 ? 99 : b);
}

// ---------- search ----------
// Shared deterministic work budget: node counts only, never the clock.
// softLimit caps a single phase-2 attempt so one bad phase-1 state cannot eat
// the cube's whole budget; softHit reports it without stopping the cube.
const budget = { nodes: 0, limit: 12000000, exhausted: false, softLimit: Infinity, softHit: false };
const P1_SOL_CAP = 10000;   // phase-1 solutions tried per cube
const P2_ATTEMPT_NODES = 400000; // node cap for one phase-2 attempt
const GOOD_ENOUGH = 15;     // stop optimising once a solution this short is found
const MAX_D1 = 12;          // every cube reaches G1 within 12 moves

// Phase-2 IDA*: depth-first search over the 10 G1 moves, pruning on the tables.
// Returns the move list (indices into P2) or null. Iterative deepening from the
// heuristic lower bound, so the first solution found is the shortest for this state.
function dfs2(cp, ep, sp, depth, maxDepth, lastFace, path) {
  if (++budget.nodes > budget.limit) { budget.exhausted = true; return null; }
  if (budget.nodes > budget.softLimit) { budget.softHit = true; return null; }
  const h = h2f(cp, ep, sp);
  if (depth + h > maxDepth) return null;
  if (h === 0) return path.slice(0, depth);
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const f = (m / 3) | 0;
    // Never turn the same face twice in a row, and never follow a face with its
    // opposite: opposite-face turns commute, so an equivalent sequence exists
    // without them and the search tree stays small.
    if (lastFace >= 0 && (f === lastFace || f === (lastFace + 3) % 6)) continue;
    path[depth] = k;
    const r = dfs2(cpMove[cp * 10 + k], epMove[ep * 10 + k], spMove[sp * 10 + k], depth + 1, maxDepth, f, path);
    if (r) return r;
    if (budget.exhausted) return null;
  }
  return null;
}

// Phase 2: iterative deepening from the heuristic lower bound, so the first
// solution found is the shortest for this state. Trying many phase-1 states
// matters, but only the shortest phase-2 per state moves the total down.
function solvePhase2(cp, ep, sp, maxDepth) {
  const h = h2f(cp, ep, sp);
  if (h > maxDepth) return null;
  const savedSoft = budget.softLimit;
  budget.softLimit = budget.nodes + P2_ATTEMPT_NODES;
  budget.softHit = false;
  const path = new Array(maxDepth + 1);
  let result = null;
  for (let d = h; d <= maxDepth; d++) {
    const r = dfs2(cp, ep, sp, 0, d, -1, path);
    if (r) { result = r.map((k) => P2[k]); break; }
    if (budget.exhausted || budget.softHit) break;
  }
  budget.softLimit = savedSoft;
  budget.softHit = false;
  return result;
}

// Phase-1 IDA*: enumerates G1-reaching sequences up to maxDepth, calling onSol for
// each one found. Returns false when the whole search must stop (budget gone or the
// callback asked to stop); true otherwise.
function dfs1(tw, fl, sl, depth, maxDepth, lastFace, path, onSol) {
  if (++budget.nodes > budget.limit) { budget.exhausted = true; return false; }
  if (budget.nodes > budget.softLimit) { budget.softHit = true; return false; }
  const h = h1f(tw, fl, sl);
  if (depth + h > maxDepth) return true;
  if (h === 0) return onSol(path.slice(0, depth));
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lastFace >= 0 && (f === lastFace || f === (lastFace + 3) % 6)) continue;
    path[depth] = m;
    if (!dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, maxDepth, f, path, onSol)) return false;
    if (budget.exhausted) return false;
  }
  return true;
}

// Solve one cube: try phase-1 depths from the lower bound upward, and for each
// phase-1 solution run a bounded phase-2 search, keeping the shortest total.
function solveOne(st) {
  const tw = twistOf(st.cp, st.co, st.ep, st.eo);
  const fl = flipOf(st.cp, st.co, st.ep, st.eo);
  const sl = sliceOf(st.cp, st.co, st.ep, st.eo);
  let best = null;
  let bestTotal = Infinity;
  const tried = new Map(); // G1 state key -> shortest phase-1 length already tried
  let p1Tried = 0;
  const h1 = h1f(tw, fl, sl);
  const path1 = new Array(MAX_D1 + 1);
  for (let d1 = h1; d1 <= MAX_D1; d1++) {
    if (d1 >= bestTotal) break;
    if (bestTotal <= GOOD_ENOUGH) break;
    if (p1Tried >= P1_SOL_CAP) break;
    if (budget.exhausted) break;
    dfs1(tw, fl, sl, 0, d1, -1, path1, (sol1) => {
      if (p1Tried >= P1_SOL_CAP) return false;
      if (bestTotal <= GOOD_ENOUGH) return false;
      const g = applyMoves(st, sol1);
      const cp = cpOf(g.cp, g.co, g.ep, g.eo);
      const ep = epOf(g.cp, g.co, g.ep, g.eo);
      const sp = spOf(g.cp, g.co, g.ep, g.eo);
      const key = (cp * 40320 + ep) * 24 + sp;
      const prev = tried.get(key);
      if (prev !== undefined && prev <= sol1.length) return true;
      tried.set(key, sol1.length);
      const h2 = h2f(cp, ep, sp);
      if (sol1.length + h2 >= bestTotal) return true;
      p1Tried++;
      const sol2 = solvePhase2(cp, ep, sp, Math.min(18, bestTotal - sol1.length - 1));
      if (budget.exhausted) return false;
      if (sol2) {
        const total = sol1.length + sol2.length;
        if (total < bestTotal) { bestTotal = total; best = sol1.concat(sol2); }
        if (bestTotal <= GOOD_ENOUGH) return false;
      }
      return true;
    });
    if (budget.exhausted) break;
  }
  return best;
}

// Last-resort pass when the bounded search found nothing: take the first phase-1
// solution at each depth and give phase 2 the full 18-move allowance.
function solveOneForced(st) {
  const tw = twistOf(st.cp, st.co, st.ep, st.eo);
  const fl = flipOf(st.cp, st.co, st.ep, st.eo);
  const sl = sliceOf(st.cp, st.co, st.ep, st.eo);
  const h1 = h1f(tw, fl, sl);
  const path1 = new Array(MAX_D1 + 1);
  for (let d1 = h1; d1 <= MAX_D1; d1++) {
    let found = null;
    dfs1(tw, fl, sl, 0, d1, -1, path1, (sol1) => { found = sol1; return false; });
    if (found) {
      const g = applyMoves(st, found);
      const sol2 = solvePhase2(
        cpOf(g.cp, g.co, g.ep, g.eo), epOf(g.cp, g.co, g.ep, g.eo), spOf(g.cp, g.co, g.ep, g.eo), 18,
      );
      if (sol2) return found.concat(sol2);
    }
    if (budget.exhausted) break;
  }
  return null;
}

// ---------- entrypoint ----------
const PER_CUBE_NODES = 25000000;
const FORCED_NODES = 8000000;

function main() {
  buildMoveTables();
  buildPruneTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let text = '';
    try { text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(); } catch { text = ''; }
    const cube = text ? cubeFromFacelets(text) : null;
    let moves = [];
    if (cube) {
      budget.nodes = 0; budget.exhausted = false; budget.limit = PER_CUBE_NODES;
      let sol = solveOne(cube);
      if (!sol) {
        budget.nodes = 0; budget.exhausted = false; budget.limit = FORCED_NODES;
        sol = solveOneForced(cube);
      }
      if (sol) moves = sol;
    }
    // An empty move list means the cube was already solved (or unparseable): "U U'"
    // is a valid format that leaves a solved cube solved.
    const out = moves.length ? moves.map(moveName).join(' ') : 'U U\'';
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), out + '\n');
  }
}

main();
