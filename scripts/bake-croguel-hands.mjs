#!/usr/bin/env node
// Offline dev baker: transforms Marc's CROGUEL2 FBX hand + tex.jpg detail into compact ES2017 3D arms (`src/croguel-hands.js`).
// Run: node scripts/bake-croguel-hands.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CROGUEL_DIR = 'C:/Cluster/repos/CROGUEL2';
const HANDS_SRC = path.join(CROGUEL_DIR, 'assets-src/hands');
const HANDS_LIB = path.join(CROGUEL_DIR, 'scripts/hands');
const OUT_FILE = path.join(REPO_ROOT, 'src/croguel-hands.js');

const toUrl = (p) => new URL('file:///' + p.replace(/\\/g, '/')).href;

const { loadFbx } = await import(toUrl(path.join(HANDS_LIB, 'mesh.mjs')));
const { toHandSpace, buildSkeleton, poseMesh, vertexNormals } = await import(toUrl(path.join(HANDS_LIB, 'rig.mjs')));
const { planSkin } = await import(toUrl(path.join(HANDS_LIB, 'weights.mjs')));
const { makeDetailSampler } = await import(toUrl(path.join(HANDS_LIB, 'texture.mjs')));
const { makeContext, viewRotation, alignVectors } = await import(toUrl(path.join(HANDS_LIB, 'bake.mjs')));
const { GRIP_POSE, openPose, SWORD_HAFT } = await import(toUrl(path.join(HANDS_LIB, 'poses.data.mjs')));
const { FOREARM_CLIP_Y, WRIST, FOREARM_DIR, FINGERS } = await import(toUrl(path.join(HANDS_LIB, 'rig.data.mjs')));
const { solveFingers } = await import(toUrl(path.join(HANDS_LIB, 'grip.mjs')));
const { solveThumb } = await import(toUrl(path.join(HANDS_LIB, 'thumb.mjs')));
const { xform, sub, add, mul, dot, len, norm, cross, rotAbout, mmul, xdir } = await import(toUrl(path.join(HANDS_LIB, 'math3.mjs')));

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function decodeTexJpg(texPath) {
  const pyCode = [
    'import json, sys',
    'from PIL import Image',
    `im = Image.open(${JSON.stringify(texPath)}).convert('RGBA')`,
    "sys.stdout.buffer.write((json.dumps({'w': im.width, 'h': im.height}) + '\\n').encode('utf-8'))",
    'sys.stdout.buffer.write(im.tobytes())',
  ].join('\n');
  const raw = execFileSync('python', ['-c', pyCode], { maxBuffer: 8 * 1024 * 1024 });
  const nl = raw.indexOf(10);
  const meta = JSON.parse(raw.subarray(0, nl).toString('utf8'));
  return { w: meta.w, h: meta.h, data: new Uint8Array(raw.subarray(nl + 1)) };
}

/**
 * Garland-Heckbert QEM edge-collapse decimator with normal-flip and manifold link-condition guards,
 * plus quantized grid vertex welding & degenerate triangle removal.
 */
function decimateAndClean(posIn, trisIn, colIn, uvIn, targetTris) {
  const nV = posIn.length / 3;
  const px = new Float64Array(nV);
  const py = new Float64Array(nV);
  const pz = new Float64Array(nV);
  const col = Float64Array.from(colIn);
  const uv = Float64Array.from(uvIn);
  for (let i = 0; i < nV; i++) {
    px[i] = posIn[i * 3];
    py[i] = posIn[i * 3 + 1];
    pz[i] = posIn[i * 3 + 2];
  }

  const nT = trisIn.length / 3;
  const tv = new Int32Array(trisIn);
  const aliveT = new Uint8Array(nT).fill(1);
  const aliveV = new Uint8Array(nV).fill(1);
  const vTris = Array.from({ length: nV }, () => new Set());
  for (let t = 0; t < nT; t++) {
    const a = tv[t * 3], b = tv[t * 3 + 1], c = tv[t * 3 + 2];
    if (a === b || b === c || a === c) {
      aliveT[t] = 0;
      continue;
    }
    vTris[a].add(t);
    vTris[b].add(t);
    vTris[c].add(t);
  }

  const Q = Array.from({ length: nV }, () => new Float64Array(10));
  const addPlane = (vi, a, b, c, d, w) => {
    const q = Q[vi];
    q[0] += a * a * w; q[1] += a * b * w; q[2] += a * c * w; q[3] += a * d * w;
    q[4] += b * b * w; q[5] += b * c * w; q[6] += b * d * w;
    q[7] += c * c * w; q[8] += c * d * w;
    q[9] += d * d * w;
  };

  const edgeCnt = new Map();
  for (let t = 0; t < nT; t++) {
    if (!aliveT[t]) continue;
    const i0 = tv[t * 3], i1 = tv[t * 3 + 1], i2 = tv[t * 3 + 2];
    const ux = px[i1] - px[i0], uy = py[i1] - py[i0], uz = pz[i1] - pz[i0];
    const vx = px[i2] - px[i0], vy = py[i2] - py[i0], vz = pz[i2] - pz[i0];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-12) {
      aliveT[t] = 0;
      vTris[i0].delete(t);
      vTris[i1].delete(t);
      vTris[i2].delete(t);
      continue;
    }
    nx /= area2; ny /= area2; nz /= area2;
    const d = -(nx * px[i0] + ny * py[i0] + nz * pz[i0]);
    const w = area2 * 0.5;
    addPlane(i0, nx, ny, nz, d, w);
    addPlane(i1, nx, ny, nz, d, w);
    addPlane(i2, nx, ny, nz, d, w);
    for (let k = 0; k < 3; k++) {
      const a = tv[t * 3 + k], b = tv[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!edgeCnt.has(key)) edgeCnt.set(key, []);
      edgeCnt.get(key).push(t);
    }
  }

  const isBoundary = new Uint8Array(nV);
  for (const [k, ts] of edgeCnt) {
    if (ts.length === 1) {
      const [a, b] = k.split(',').map(Number);
      isBoundary[a] = 1;
      isBoundary[b] = 1;
      const t = ts[0];
      const i0 = tv[t * 3], i1 = tv[t * 3 + 1], i2 = tv[t * 3 + 2];
      const ux = px[i1] - px[i0], uy = py[i1] - py[i0], uz = pz[i1] - pz[i0];
      const vx = px[i2] - px[i0], vy = py[i2] - py[i0], vz = pz[i2] - pz[i0];
      const fn = norm([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
      const ed = norm([px[b] - px[a], py[b] - py[a], pz[b] - pz[a]]);
      const bn = norm(cross(ed, fn));
      const bd = -(bn[0] * px[a] + bn[1] * py[a] + bn[2] * pz[a]);
      addPlane(a, bn[0], bn[1], bn[2], bd, 0.4);
      addPlane(b, bn[0], bn[1], bn[2], bd, 0.4);
    }
  }

  const evalQ = (q, x, y, z) =>
    q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x +
    q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y +
    q[7] * z * z + 2 * q[8] * z + q[9];

  const evalEdge = (u, v) => {
    const qu = Q[u], qv = Q[v];
    const q = new Float64Array(10);
    for (let i = 0; i < 10; i++) q[i] = qu[i] + qv[i];
    const mx = (px[u] + px[v]) * 0.5, my = (py[u] + py[v]) * 0.5, mz = (pz[u] + pz[v]) * 0.5;
    let bx = mx, by = my, bz = mz, be = evalQ(q, mx, my, mz), bt = 0.5;
    if (!isBoundary[u] || isBoundary[v]) {
      const eu = evalQ(q, px[u], py[u], pz[u]);
      if (eu < be) { be = eu; bx = px[u]; by = py[u]; bz = pz[u]; bt = 0; }
    }
    if (!isBoundary[v] || isBoundary[u]) {
      const ev = evalQ(q, px[v], py[v], pz[v]);
      if (ev < be) { be = ev; bx = px[v]; by = py[v]; bz = pz[v]; bt = 1; }
    }
    if (isBoundary[u] && !isBoundary[v]) { bx = px[u]; by = py[u]; bz = pz[u]; bt = 0; be = evalQ(q, bx, by, bz) + 0.008; }
    if (isBoundary[v] && !isBoundary[u]) { bx = px[v]; by = py[v]; bz = pz[v]; bt = 1; be = evalQ(q, bx, by, bz) + 0.008; }
    const edgeLen = Math.hypot(px[u] - px[v], py[u] - py[v], pz[u] - pz[v]);
    return { err: Math.max(0, be) + edgeLen * edgeLen * 1e-5, x: bx, y: by, z: bz, t: bt };
  };

  const heap = [];
  const pushHeap = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].err <= heap[i].err) break;
      const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
      i = p;
    }
  };
  const popHeap = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      while (true) {
        let best = i, l = 2 * i + 1, r = 2 * i + 2;
        if (l < n && heap[l].err < heap[best].err) best = l;
        if (r < n && heap[r].err < heap[best].err) best = r;
        if (best === i) break;
        const tmp = heap[i]; heap[i] = heap[best]; heap[best] = tmp;
        i = best;
      }
    }
    return top;
  };

  const vVer = new Int32Array(nV);
  const enqueueNeighbors = (u) => {
    const nbrs = new Set();
    for (const t of vTris[u]) {
      for (let k = 0; k < 3; k++) {
        const w = tv[t * 3 + k];
        if (w !== u && aliveV[w]) nbrs.add(w);
      }
    }
    for (const w of nbrs) {
      const a = Math.min(u, w), b = Math.max(u, w);
      pushHeap({ a, b, va: vVer[a], vb: vVer[b], ...evalEdge(a, b) });
    }
  };

  for (const k of edgeCnt.keys()) {
    const [a, b] = k.split(',').map(Number);
    if (!aliveV[a] || !aliveV[b]) continue;
    pushHeap({ a, b, va: 0, vb: 0, ...evalEdge(a, b) });
  }

  let curTris = 0;
  for (let t = 0; t < nT; t++) if (aliveT[t]) curTris++;

  const getNbrVerts = (u) => {
    const s = new Set();
    for (const t of vTris[u]) {
      for (let k = 0; k < 3; k++) {
        const w = tv[t * 3 + k];
        if (w !== u) s.add(w);
      }
    }
    return s;
  };

  while (curTris > targetTris && heap.length) {
    const item = popHeap();
    const { a, b, va, vb, x, y, z, t } = item;
    if (!aliveV[a] || !aliveV[b] || vVer[a] !== va || vVer[b] !== vb) continue;

    const na = getNbrVerts(a), nb = getNbrVerts(b);
    let sharedVerts = 0;
    for (const w of na) if (nb.has(w)) sharedVerts++;
    let sharedTris = 0;
    for (const ti of vTris[a]) if (vTris[b].has(ti)) sharedTris++;
    if (sharedVerts !== sharedTris || sharedTris === 0) continue;

    let bad = false;
    for (const ti of [...vTris[a], ...vTris[b]]) {
      const i0 = tv[ti * 3], i1 = tv[ti * 3 + 1], i2 = tv[ti * 3 + 2];
      const hasA = i0 === a || i1 === a || i2 === a;
      const hasB = i0 === b || i1 === b || i2 === b;
      if (hasA && hasB) continue;
      const ux0 = px[i1] - px[i0], uy0 = py[i1] - py[i0], uz0 = pz[i1] - pz[i0];
      const vx0 = px[i2] - px[i0], vy0 = py[i2] - py[i0], vz0 = pz[i2] - pz[i0];
      const nx0 = uy0 * vz0 - uz0 * vy0, ny0 = uz0 * vx0 - ux0 * vz0, nz0 = ux0 * vy0 - uy0 * vx0;
      const l0 = Math.hypot(nx0, ny0, nz0);
      const p0x = (i0 === a || i0 === b) ? x : px[i0], p0y = (i0 === a || i0 === b) ? y : py[i0], p0z = (i0 === a || i0 === b) ? z : pz[i0];
      const p1x = (i1 === a || i1 === b) ? x : px[i1], p1y = (i1 === a || i1 === b) ? y : py[i1], p1z = (i1 === a || i1 === b) ? z : pz[i1];
      const p2x = (i2 === a || i2 === b) ? x : px[i2], p2y = (i2 === a || i2 === b) ? y : py[i2], p2z = (i2 === a || i2 === b) ? z : pz[i2];
      const ux1 = p1x - p0x, uy1 = p1y - p0y, uz1 = p1z - p0z;
      const vx1 = p2x - p0x, vy1 = p2y - p0y, vz1 = p2z - p0z;
      const nx1 = uy1 * vz1 - uz1 * vy1, ny1 = uz1 * vx1 - ux1 * vz1, nz1 = ux1 * vy1 - uy1 * vx1;
      const l1 = Math.hypot(nx1, ny1, nz1);
      if (l1 < 1e-10) { bad = true; break; }
      if (l0 > 1e-10 && (nx0 * nx1 + ny0 * ny1 + nz0 * nz1) / (l0 * l1) < 0.25) { bad = true; break; }
    }
    if (bad) continue;

    px[a] = x; py[a] = y; pz[a] = z;
    for (let k = 0; k < 10; k++) Q[a][k] += Q[b][k];
    if (isBoundary[b]) isBoundary[a] = 1;
    for (let c = 0; c < 3; c++) col[a * 3 + c] = col[a * 3 + c] * (1 - t) + col[b * 3 + c] * t;
    for (let c = 0; c < 2; c++) uv[a * 2 + c] = uv[a * 2 + c] * (1 - t) + uv[b * 2 + c] * t;

    const bTris = Array.from(vTris[b]);
    for (const ti of bTris) {
      if (vTris[a].has(ti)) {
        aliveT[ti] = 0;
        curTris--;
        for (let k = 0; k < 3; k++) vTris[tv[ti * 3 + k]].delete(ti);
      } else {
        for (let k = 0; k < 3; k++) if (tv[ti * 3 + k] === b) tv[ti * 3 + k] = a;
        vTris[a].add(ti);
        vTris[b].delete(ti);
      }
    }
    aliveV[b] = 0;
    vVer[a]++;
    for (const w of getNbrVerts(a)) vVer[w]++;
    enqueueNeighbors(a);
    for (const w of getNbrVerts(a)) enqueueNeighbors(w);
  }

  // Quantized grid welding (0.0015 step) + degenerate triangle removal
  const gridMap = new Map();
  const remap = new Int32Array(nV).fill(-1);
  const wPos = [];
  const wCol = [];
  const wUv = [];
  const wCnt = [];
  const qStep = 0.0015;

  for (let i = 0; i < nV; i++) {
    if (!aliveV[i] || vTris[i].size === 0) continue;
    const gk = `${Math.round(px[i] / qStep)},${Math.round(py[i] / qStep)},${Math.round(pz[i] / qStep)}`;
    let wid = gridMap.get(gk);
    if (wid === undefined) {
      wid = wPos.length / 3;
      gridMap.set(gk, wid);
      wPos.push(px[i], py[i], pz[i]);
      wCol.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]);
      wUv.push(uv[i * 2], uv[i * 2 + 1]);
      wCnt.push(1);
    } else {
      const n = wCnt[wid] + 1;
      wCnt[wid] = n;
      wPos[wid * 3] += (px[i] - wPos[wid * 3]) / n;
      wPos[wid * 3 + 1] += (py[i] - wPos[wid * 3 + 1]) / n;
      wPos[wid * 3 + 2] += (pz[i] - wPos[wid * 3 + 2]) / n;
      for (let c = 0; c < 3; c++) wCol[wid * 3 + c] += (col[i * 3 + c] - wCol[wid * 3 + c]) / n;
      for (let c = 0; c < 2; c++) wUv[wid * 2 + c] += (uv[i * 2 + c] - wUv[wid * 2 + c]) / n;
    }
    remap[i] = wid;
  }

  const rawTris = [];
  for (let t = 0; t < nT; t++) {
    if (!aliveT[t]) continue;
    const i0 = remap[tv[t * 3]], i1 = remap[tv[t * 3 + 1]], i2 = remap[tv[t * 3 + 2]];
    if (i0 < 0 || i1 < 0 || i2 < 0 || i0 === i1 || i1 === i2 || i0 === i2) continue;
    const ax = wPos[i1 * 3] - wPos[i0 * 3], ay = wPos[i1 * 3 + 1] - wPos[i0 * 3 + 1], az = wPos[i1 * 3 + 2] - wPos[i0 * 3 + 2];
    const bx = wPos[i2 * 3] - wPos[i0 * 3], by = wPos[i2 * 3 + 1] - wPos[i0 * 3 + 1], bz = wPos[i2 * 3 + 2] - wPos[i0 * 3 + 2];
    const area2 = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    if (area2 < 1e-8) continue;
    rawTris.push(i0, i1, i2);
  }

  // Reorder vertices by triangle BFS traversal for tight delta-encoding locality
  const finalNW = wPos.length / 3;
  const order = [];
  const seenV = new Uint8Array(finalNW);
  for (let i = 0; i < rawTris.length; i++) {
    const v = rawTris[i];
    if (!seenV[v]) {
      seenV[v] = 1;
      order.push(v);
    }
  }
  const invOrder = new Int32Array(finalNW).fill(-1);
  const fPos = new Float32Array(order.length * 3);
  const fCol = new Float32Array(order.length * 3);
  const fUv = new Float32Array(order.length * 2);
  for (let i = 0; i < order.length; i++) {
    const ov = order[i];
    invOrder[ov] = i;
    fPos[i * 3] = wPos[ov * 3];
    fPos[i * 3 + 1] = wPos[ov * 3 + 1];
    fPos[i * 3 + 2] = wPos[ov * 3 + 2];
    fCol[i * 3] = wCol[ov * 3];
    fCol[i * 3 + 1] = wCol[ov * 3 + 1];
    fCol[i * 3 + 2] = wCol[ov * 3 + 2];
    fUv[i * 2] = wUv[ov * 2];
    fUv[i * 2 + 1] = wUv[ov * 2 + 1];
  }
  const fTris = new Uint16Array(rawTris.length);
  for (let i = 0; i < rawTris.length; i++) fTris[i] = invOrder[rawTris[i]];

  const nrm = vertexNormals({ nW: order.length, tris: fTris }, fPos);
  return { nW: order.length, pos: fPos, nrm, col: fCol, uv: fUv, tris: fTris };
}

/**
 * Transform posed hand into viewmodel local coordinates, optionally mirroring X,
 * and smoothly bending the forearm past the wrist toward `elbowDir` via parallel transport.
 */
function transformToViewmodel(hs, posedPos, skinCol, vUv, opts) {
  const { R, anchor, mirrorX, wristHand = WRIST, foreDirHand = FOREARM_DIR, scale, offset, elbowDir, wristStart = 0.14, bendLen = 0.65 } = opts;
  const nW = hs.nW;
  const outPos = new Float32Array(nW * 3);
  const foreAxisHand = norm(foreDirHand);
  const wristV = xform(R, sub(wristHand, anchor));
  wristV[0] *= mirrorX;
  const dir0Raw = xdir(R, foreAxisHand);
  dir0Raw[0] *= mirrorX;
  const dir0 = norm(dir0Raw);
  const dirTarget = norm(elbowDir);

  const bendRot = (u) => {
    const s = u * u * (3 - 2 * u);
    const curDir = norm([
      dir0[0] * (1 - s) + dirTarget[0] * s,
      dir0[1] * (1 - s) + dirTarget[1] * s,
      dir0[2] * (1 - s) + dirTarget[2] * s,
    ]);
    return { rot: alignVectors(dir0, curDir), dir: curDir };
  };

  // Precompute centerline curve points at sample steps so radial displacement stays continuous
  const STEPS = 64;
  const arcPts = [[0, 0, 0]];
  const arcDirs = [dir0];
  const stepLen = bendLen / STEPS;
  for (let i = 1; i <= STEPS; i++) {
    const u = (i - 0.5) / STEPS;
    const { dir } = bendRot(u);
    const prev = arcPts[i - 1];
    arcPts.push([prev[0] + dir[0] * stepLen, prev[1] + dir[1] * stepLen, prev[2] + dir[2] * stepLen]);
    arcDirs.push(dir);
  }

  for (let i = 0; i < nW; i++) {
    const p = [posedPos[i * 3], posedPos[i * 3 + 1], posedPos[i * 3 + 2]];
    const vp = xform(R, sub(p, anchor));
    vp[0] *= mirrorX;

    const rel = sub(vp, wristV);
    const along = dot(rel, dir0);
    let finalV = vp;
    if (along > wristStart) {
      const sAlong = along - wristStart;
      const radial = sub(rel, mul(dir0, along));
      const wristEndPt = add(wristV, mul(dir0, wristStart));
      if (sAlong <= bendLen) {
        const fIdx = (sAlong / bendLen) * STEPS;
        const i0 = Math.min(STEPS - 1, Math.floor(fIdx));
        const frac = fIdx - i0;
        const cPt = [
          arcPts[i0][0] * (1 - frac) + arcPts[i0 + 1][0] * frac,
          arcPts[i0][1] * (1 - frac) + arcPts[i0 + 1][1] * frac,
          arcPts[i0][2] * (1 - frac) + arcPts[i0 + 1][2] * frac,
        ];
        const { rot } = bendRot(sAlong / bendLen);
        const rRot = xdir(rot, radial);
        finalV = add(add(wristEndPt, cPt), rRot);
      } else {
        const extra = sAlong - bendLen;
        const endPt = add(arcPts[STEPS], mul(dirTarget, extra));
        const rot = alignVectors(dir0, dirTarget);
        const rRot = xdir(rot, radial);
        finalV = add(add(wristEndPt, endPt), rRot);
      }
    }

    outPos[i * 3] = finalV[0] * scale + offset[0];
    outPos[i * 3 + 1] = finalV[1] * scale + offset[1];
    outPos[i * 3 + 2] = finalV[2] * scale + offset[2];
  }

  const outTris = Int32Array.from(hs.tris);
  if (mirrorX < 0) {
    for (let t = 0; t < outTris.length; t += 3) {
      const tmp = outTris[t + 1];
      outTris[t + 1] = outTris[t + 2];
      outTris[t + 2] = tmp;
    }
  }
  return { pos: outPos, tris: outTris, col: Float32Array.from(skinCol), uv: Float32Array.from(vUv) };
}

function verifyOutwardWinding(mesh, label) {
  let signedVol = 0;
  let aligned = 0;
  const totalT = mesh.tris.length / 3;
  for (let t = 0; t < mesh.tris.length; t += 3) {
    const a = mesh.tris[t], b = mesh.tris[t + 1], c = mesh.tris[t + 2];
    const p0 = [mesh.pos[a * 3], mesh.pos[a * 3 + 1], mesh.pos[a * 3 + 2]];
    const p1 = [mesh.pos[b * 3], mesh.pos[b * 3 + 1], mesh.pos[b * 3 + 2]];
    const p2 = [mesh.pos[c * 3], mesh.pos[c * 3 + 1], mesh.pos[c * 3 + 2]];
    signedVol += dot(p0, cross(p1, p2)) / 6;
    const fn = cross(sub(p1, p0), sub(p2, p0));
    const vn = [
      mesh.nrm[a * 3] + mesh.nrm[b * 3] + mesh.nrm[c * 3],
      mesh.nrm[a * 3 + 1] + mesh.nrm[b * 3 + 1] + mesh.nrm[c * 3 + 1],
      mesh.nrm[a * 3 + 2] + mesh.nrm[b * 3 + 2] + mesh.nrm[c * 3 + 2],
    ];
    if (dot(fn, vn) > 0) aligned++;
  }
  if (aligned < totalT * 0.99 || signedVol <= 0) {
    throw new Error(`${label} failed outward normal verification: aligned=${aligned}/${totalT}, signedVol=${signedVol}`);
  }
  return { aligned, totalT, signedVol };
}

function packHandData(mesh) {
  const nV = mesh.nW;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < nV; i++) {
    const x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
  const maxHalf = Math.max((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5, 1e-4);
  // 16383 max amplitude guarantees consecutive Int16 deltas stay strictly inside [-32766, +32766]
  const scale = maxHalf / 16383;

  const qPos = new Int16Array(nV * 3);
  const dPos = [];
  let px0 = 0, py0 = 0, pz0 = 0;
  for (let i = 0; i < nV; i++) {
    const qx = clamp(Math.round((mesh.pos[i * 3] - cx) / scale), -16383, 16383);
    const qy = clamp(Math.round((mesh.pos[i * 3 + 1] - cy) / scale), -16383, 16383);
    const qz = clamp(Math.round((mesh.pos[i * 3 + 2] - cz) / scale), -16383, 16383);
    qPos[i * 3] = qx; qPos[i * 3 + 1] = qy; qPos[i * 3 + 2] = qz;
    const dx = qx - px0, dy = qy - py0, dz = qz - pz0;
    if (dx < -32767 || dx > 32767 || dy < -32767 || dy > 32767 || dz < -32767 || dz > 32767) {
      throw new Error('Int16 delta overflow');
    }
    dPos.push(dx, dy, dz);
    px0 = qx; py0 = qy; pz0 = qz;
  }

  const qNrm = [];
  for (let i = 0; i < nV * 3; i++) {
    qNrm.push(clamp(Math.round(mesh.nrm[i] * 127), -127, 127));
  }

  const qCol = [];
  for (let i = 0; i < nV * 3; i++) {
    qCol.push(clamp(Math.round(mesh.col[i]), 0, 255));
  }

  const qUv = [];
  for (let i = 0; i < nV * 2; i++) {
    qUv.push(clamp(Math.round(mesh.uv[i] * 255), 0, 255));
  }

  const idx = Array.from(mesh.tris);

  return {
    origin: [+cx.toFixed(6), +cy.toFixed(6), +cz.toFixed(6)],
    scale: +scale.toFixed(9),
    vCount: nV,
    tCount: mesh.tris.length / 3,
    dPos,
    qNrm,
    qCol,
    qUv,
    idx,
  };
}

// ---------------------------------------------------------------------------
// Main Bake Pipeline
// ---------------------------------------------------------------------------
const texImg = decodeTexJpg(path.join(HANDS_SRC, 'tex.jpg'));
const fbxMesh = await loadFbx(path.join(HANDS_SRC, 'hand.fbx'));
const hs = toHandSpace(fbxMesh, FOREARM_CLIP_Y, { rings: 8, step: 0.13, flare: 0.015 });
const bones = buildSkeleton();
const sk = planSkin(hs, bones);
const detail = makeDetailSampler(texImg);
const ctx = makeContext({ hs, bones, sk, detail });

const vUv = new Float32Array(hs.nW * 2);
const vDetail = new Float32Array(hs.nW);
const vCnt = new Uint16Array(hs.nW);
for (let t = 0; t < hs.tris.length; t += 3) {
  for (let k = 0; k < 3; k++) {
    const v = hs.tris[t + k];
    const u = hs.uvTri[(t / 3) * 6 + k * 2];
    const vv = hs.uvTri[(t / 3) * 6 + k * 2 + 1];
    vUv[v * 2] += u;
    vUv[v * 2 + 1] += vv;
    vDetail[v] += detail(u, vv);
    vCnt[v]++;
  }
}
for (let v = 0; v < hs.nW; v++) {
  if (vCnt[v]) {
    vUv[v * 2] /= vCnt[v];
    vUv[v * 2 + 1] /= vCnt[v];
    vDetail[v] /= vCnt[v];
  }
}

// Warm stylized sRGB skin colors with knuckle/crease/nail & tex.jpg luminance detail
const skinCol = new Float32Array(hs.nW * 3);
const BASE_SKIN = [236, 174, 134];
const CREASE_COL = [184, 118, 92];
const NAIL_COL = [250, 218, 206];
for (let v = 0; v < hs.nW; v++) {
  const d = vDetail[v];
  const n = ctx.nail[v];
  const c = ctx.crease[v];
  const palmDist = clamp(hs.pos[v * 3 + 2] / 0.12, -1, 1);
  const shade = 1 + d * 0.28 + (palmDist < 0 ? 0.05 * palmDist : 0.025);
  let r = BASE_SKIN[0] * shade;
  let g = BASE_SKIN[1] * shade;
  let b = BASE_SKIN[2] * shade;
  if (c > 0) {
    const ct = c * 0.38;
    r = r * (1 - ct) + CREASE_COL[0] * ct;
    g = g * (1 - ct) + CREASE_COL[1] * ct;
    b = b * (1 - ct) + CREASE_COL[2] * ct;
  }
  if (n > 0) {
    const nt = n * 0.55;
    r = r * (1 - nt) + NAIL_COL[0] * nt;
    g = g * (1 - nt) + NAIL_COL[1] * nt;
    b = b * (1 - nt) + NAIL_COL[2] * nt;
  }
  skinCol[v * 3] = clamp(r, 0, 255);
  skinCol[v * 3 + 1] = clamp(g, 0, 255);
  skinCol[v * 3 + 2] = clamp(b, 0, 255);
}

// 1. RIGHT HAND: sword-grip pose (`GRIP_POSE`), palm gripping weapon haft along +Y at (0, -0.105, 0)
let gripPose = solveFingers(ctx, { ...GRIP_POSE, thumb: { cmc: [0, 0, 0], mcp: 0, ip: 0 } }, SWORD_HAFT, { tol: 0.0005, press: 0 });
gripPose = solveThumb(ctx, gripPose, SWORD_HAFT, { style: 'wrap' });
const pmRight = poseMesh(hs, sk, bones, gripPose);

const R_right = viewRotation(SWORD_HAFT.d, { roll: 118, pitch: 0 });
const rightView = transformToViewmodel(hs, pmRight.pos, skinCol, vUv, {
  R: R_right,
  anchor: SWORD_HAFT.p,
  mirrorX: 1,
  wristHand: WRIST,
  foreDirHand: FOREARM_DIR,
  scale: 1.26,
  offset: [0.0, -0.105, 0.0],
  elbowDir: [0.54, -0.78, 0.36],
  wristStart: 0.14,
  bendLen: 0.65,
});
const rightMesh = decimateAndClean(rightView.pos, rightView.tris, rightView.col, rightView.uv, 680);
const rightAudit = verifyOutwardWinding(rightMesh, 'right');

// 2. LEFT HAND: cupped open spell-casting pose (`openPose(34, 0.95)`), mirrored to left hand, palm facing up
const pmLeft = poseMesh(hs, sk, bones, openPose(34, 0.95));
const matFromEulerXYZ = (rx, ry, rz) =>
  mmul(rotAbout([1, 0, 0], rx), mmul(rotAbout([0, 1, 0], ry), rotAbout([0, 0, 1], rz)));
// Base: rotY(PI) then rotX(-PI/2) puts palm -Z -> +Y, fingers +Y -> -Z, mirrored thumb +X -> -X
const R_leftBase = mmul(rotAbout([1, 0, 0], -Math.PI / 2), rotAbout([0, 1, 0], Math.PI));
// Expressive tilt: fingers angled gently up (+0.32 rad), inward yaw (-0.26 rad), slight palm-in roll (-0.22 rad)
const R_left = mmul(matFromEulerXYZ(0.32, -0.26, -0.22), R_leftBase);
const palmAnchor = [
  (WRIST[0] + FINGERS.middle.mcp[0]) * 0.5,
  (WRIST[1] + FINGERS.middle.mcp[1]) * 0.5,
  (WRIST[2] + FINGERS.middle.mcp[2]) * 0.5 - 0.02,
];

const mirrorHandPos = new Float32Array(pmLeft.pos.length);
for (let i = 0; i < hs.nW; i++) {
  mirrorHandPos[i * 3] = -pmLeft.pos[i * 3];
  mirrorHandPos[i * 3 + 1] = pmLeft.pos[i * 3 + 1];
  mirrorHandPos[i * 3 + 2] = pmLeft.pos[i * 3 + 2];
}
const mirrorAnchor = [-palmAnchor[0], palmAnchor[1], palmAnchor[2]];
const mirrorWrist = [-WRIST[0], WRIST[1], WRIST[2]];
const mirrorForeDir = [-FOREARM_DIR[0], FOREARM_DIR[1], FOREARM_DIR[2]];
const origForMirrored = {
  ...hs,
  tris: (() => {
    const t = Int32Array.from(hs.tris);
    for (let i = 0; i < t.length; i += 3) {
      const tmp = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = tmp;
    }
    return t;
  })(),
};
const leftView = transformToViewmodel(
  origForMirrored,
  mirrorHandPos,
  skinCol,
  vUv,
  {
    R: R_left,
    anchor: mirrorAnchor,
    mirrorX: 1,
    wristHand: mirrorWrist,
    foreDirHand: mirrorForeDir,
    scale: 1.24,
    offset: [0.015, -0.068, 0.035],
    elbowDir: [-0.50, -0.78, 0.38],
    wristStart: 0.14,
    bendLen: 0.65,
  }
);
const leftMesh = decimateAndClean(leftView.pos, leftView.tris, leftView.col, leftView.uv, 680);
const leftAudit = verifyOutwardWinding(leftMesh, 'left');

const rightPack = packHandData(rightMesh);
const leftPack = packHandData(leftMesh);

const emitPack = (name, p) => [
  `const ${name} = {`,
  `  origin: [${p.origin.join(',')}],`,
  `  scale: ${p.scale},`,
  `  vCount: ${p.vCount},`,
  `  dPos: new Int16Array([${p.dPos.join(',')}]),`,
  `  qNrm: new Int8Array([${p.qNrm.join(',')}]),`,
  `  qCol: new Uint8Array([${p.qCol.join(',')}]),`,
  `  qUv: new Uint8Array([${p.qUv.join(',')}]),`,
  `  idx: new Uint16Array([${p.idx.join(',')}])`,
  '};',
].join('\n');

const outSrc = `// Auto-generated by scripts/bake-croguel-hands.mjs from CROGUEL2 hand.fbx + tex.jpg.
// Chrome 61 / ES2017 safe, zero external dependencies, FrontSide outward normals verified.
import * as THREE from 'three';

${emitPack('HAND_RIGHT', rightPack)}

${emitPack('HAND_LEFT', leftPack)}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function decodeHandGeometry(pack) {
  const vc = pack.vCount;
  const positions = new Float32Array(vc * 3);
  const normals = new Float32Array(vc * 3);
  const colors = new Float32Array(vc * 3);
  const uvs = new Float32Array(vc * 2);

  const ox = pack.origin[0];
  const oy = pack.origin[1];
  const oz = pack.origin[2];
  const sc = pack.scale;

  let qx = 0;
  let qy = 0;
  let qz = 0;
  for (let i = 0; i < vc; i++) {
    const i3 = i * 3;
    qx += pack.dPos[i3];
    qy += pack.dPos[i3 + 1];
    qz += pack.dPos[i3 + 2];
    positions[i3] = ox + qx * sc;
    positions[i3 + 1] = oy + qy * sc;
    positions[i3 + 2] = oz + qz * sc;

    const nx = pack.qNrm[i3] / 127;
    const ny = pack.qNrm[i3 + 1] / 127;
    const nz = pack.qNrm[i3 + 2] / 127;
    const nl = Math.hypot(nx, ny, nz) || 1;
    normals[i3] = nx / nl;
    normals[i3 + 1] = ny / nl;
    normals[i3 + 2] = nz / nl;

    colors[i3] = srgbToLinear(pack.qCol[i3] / 255);
    colors[i3 + 1] = srgbToLinear(pack.qCol[i3 + 1] / 255);
    colors[i3 + 2] = srgbToLinear(pack.qCol[i3 + 2] / 255);

    const i2 = i * 2;
    uvs[i2] = pack.qUv[i2] / 255;
    uvs[i2 + 1] = pack.qUv[i2 + 1] / 255;
  }

  const indices = new Uint16Array(pack.idx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.sharedToyGeo = false;
  return geo;
}

export function buildCroguelHandGeometry(side) {
  const pack = side === 'left' ? HAND_LEFT : HAND_RIGHT;
  return decodeHandGeometry(pack);
}
`;

fs.writeFileSync(OUT_FILE, outSrc, 'utf8');
const bytes = Buffer.byteLength(outSrc, 'utf8');
console.log(`Baked ${OUT_FILE} (${(bytes / 1024).toFixed(2)} KB)`);
console.log(`  right: ${rightPack.vCount} verts, ${rightPack.tCount} tris, aligned=${rightAudit.aligned}/${rightAudit.totalT}, vol=${rightAudit.signedVol.toFixed(5)}`);
console.log(`  left:  ${leftPack.vCount} verts, ${leftPack.tCount} tris, aligned=${leftAudit.aligned}/${leftAudit.totalT}, vol=${leftAudit.signedVol.toFixed(5)}`);
