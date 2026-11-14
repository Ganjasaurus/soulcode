// Native .clai / .clai.json (v1, v2 meshes, and v3 solid-clay volume) -> binary glTF 2.0 (.glb) converter for Soulcode.

export const MAX_CLAI_BYTES = 25 * 1024 * 1024;

const VOLUME_LIMITS = {
  cells: 64,
  size: 65,
  step: 0.1125,
  extent: 3.6,
  maxExtent: 28.8,
  maxSamples: 1_500_000,
  floor: -1.29,
  maxVertices: 64_000,
  maxTriangles: 128_000,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const safeSdf = (v) => (Math.abs(v) < 0.00001 ? (v < 0 ? -0.00001 : 0.00001) : clamp(v, -8, 8));
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

const CORNERS = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

const TETS = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
];

// Precomputed marching-tetrahedra edge-pair table (matches clai/dist/volume.js `cases`)
const CASES = Array.from({ length: 256 }, (_, mask) => {
  const triangles = [];
  for (const tet of TETS) {
    const inside = tet.filter((i) => mask & (1 << i));
    const outside = tet.filter((i) => !(mask & (1 << i)));
    if (!inside.length || !outside.length) continue;
    let faces;
    if (inside.length === 1) {
      const a = inside[0];
      faces = [outside.map((b) => [a, b])];
    } else if (outside.length === 1) {
      const b = outside[0];
      faces = [inside.map((a) => [a, b])];
    } else {
      const [a, b] = inside;
      const [c, d] = outside;
      faces = [
        [[a, c], [a, d], [b, d]],
        [[a, c], [b, d], [b, c]],
      ];
    }
    for (const face of faces) {
      const p = face.map(([a, b]) => CORNERS[a].map((v, k) => (v + CORNERS[b][k]) * 0.5));
      const u = p[1].map((v, k) => v - p[0][k]);
      const v = p[2].map((val, k) => val - p[0][k]);
      const normal = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const out = CORNERS[outside[0]].map((val, k) => val - CORNERS[inside[0]][k]);
      if (normal.reduce((s, val, k) => s + val * out[k], 0) < 0) {
        [face[1], face[2]] = [face[2], face[1]];
      }
      for (const [a, b] of face) {
        triangles.push(a < b ? [a, b] : [b, a]);
      }
    }
  }
  return triangles;
});

function toUint8View(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  return null;
}

export function isClaiFilename(name) {
  if (typeof name !== 'string') return false;
  return /\.clai(?:\.json)?$/i.test(name.trim());
}

export function looksLikeClaiJsonBytes(bytes) {
  const u8 = toUint8View(bytes);
  if (!u8 || u8.byteLength < 15 || u8.byteLength > MAX_CLAI_BYTES) return false;
  let start = 0;
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) start = 3;
  while (start < u8.length && (u8[start] === 0x20 || u8[start] === 0x09 || u8[start] === 0x0a || u8[start] === 0x0d)) {
    start++;
  }
  if (start >= u8.length || u8[start] !== 0x7b /* '{' */) return false;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const headLen = Math.min(u8.length - start, 4096);
  const head = decoder.decode(u8.subarray(start, start + headLen));
  if (/"format"\s*:\s*"clai"/.test(head)) return true;

  if (u8.length - start > headLen) {
    const tailStart = Math.max(start, u8.length - 4096);
    const tail = decoder.decode(u8.subarray(tailStart));
    if (/"format"\s*:\s*"clai"/.test(tail)) return true;
  }
  return false;
}

function decodeBase64Bytes(b64) {
  const clean = b64.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const padLen = (4 - (clean.length % 4)) % 4;
  const bin = atob(clean + '==='.slice(0, padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function resolveGridLayout(raw) {
  const gridVer = raw.grid;
  const isStandardGrid = gridVer === 1 || gridVer === 2 || gridVer === 3;

  let size;
  if (finite3(raw.size)) {
    size = [Math.round(raw.size[0]), Math.round(raw.size[1]), Math.round(raw.size[2])];
  } else if (typeof raw.res === 'number' && Number.isFinite(raw.res)) {
    const n = Math.round(clamp(raw.res, 8, 96)) + 1;
    size = [n, n, n];
  } else {
    size = [VOLUME_LIMITS.size, VOLUME_LIMITS.size, VOLUME_LIMITS.size];
  }

  if (size.some((n) => !Number.isInteger(n) || n < 9 || n > 513)) {
    throw new Error('This .clai file has invalid volume dimensions.');
  }
  const count = size[0] * size[1] * size[2];
  if (count > VOLUME_LIMITS.maxSamples) {
    throw new Error('This .clai volume exceeds the maximum sample budget.');
  }

  const rawExtent =
    gridVer === 1
      ? VOLUME_LIMITS.extent
      : typeof raw.extent === 'number'
        ? raw.extent
        : VOLUME_LIMITS.extent;
  if (!Number.isFinite(rawExtent) || rawExtent <= 0.05 || rawExtent > VOLUME_LIMITS.maxExtent) {
    throw new Error('This .clai file has an invalid workspace extent.');
  }
  const extent = rawExtent;

  const defaultOriginY = isStandardGrid ? -VOLUME_LIMITS.extent : -extent;
  const origin =
    gridVer === 3 && finite3(raw.origin)
      ? [raw.origin[0], raw.origin[1], raw.origin[2]]
      : !isStandardGrid && finite3(raw.origin)
        ? [raw.origin[0], raw.origin[1], raw.origin[2]]
        : [-extent, defaultOriginY, -extent];
  if (origin.some((v) => Math.abs(v) > 100)) {
    throw new Error('This .clai file has an invalid volume origin.');
  }

  const defaultStep = (extent * 2) / ((isStandardGrid ? VOLUME_LIMITS.size : size[0]) - 1);
  const step =
    (gridVer === 3 || !isStandardGrid) && typeof raw.step === 'number' && Number.isFinite(raw.step)
      ? raw.step
      : defaultStep;
  if (!Number.isFinite(step) || step <= 0.001 || step > VOLUME_LIMITS.maxExtent / 4) {
    throw new Error('This .clai file has an invalid sample step.');
  }

  return { extent, size, origin, step, encloseBoundary: isStandardGrid };
}

export function decodeVolume(rawVolume) {
  if (!rawVolume || typeof rawVolume !== 'object') {
    throw new Error('This .clai file is missing solid clay volume data.');
  }
  if (rawVolume.grid !== undefined && rawVolume.grid !== 1 && rawVolume.grid !== 2 && rawVolume.grid !== 3) {
    throw new Error('Unsupported .clai solid grid version.');
  }
  const grid = resolveGridLayout(rawVolume);
  const count = grid.size[0] * grid.size[1] * grid.size[2];

  let values;
  const rawValues = rawVolume.values ?? rawVolume.sdf;
  if (typeof rawValues === 'string') {
    const bytes = decodeBase64Bytes(rawValues);
    if (bytes.byteLength !== count * 4) {
      throw new Error('This .clai file has incomplete solid scalar data.');
    }
    values = new Float32Array(bytes.buffer, bytes.byteOffset, count);
  } else if (Array.isArray(rawValues) || rawValues instanceof Float32Array) {
    if (rawValues.length !== count) {
      throw new Error('This .clai file has incomplete solid scalar data.');
    }
    values = Float32Array.from(rawValues);
  } else {
    throw new Error('This .clai file is missing solid scalar values.');
  }

  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i]) || Math.abs(values[i]) > 64) {
      throw new Error('This .clai file contains invalid scalar values.');
    }
  }

  let pigment;
  const rawPigment = rawVolume.pigment ?? rawVolume.colors;
  if (typeof rawPigment === 'string') {
    const bytes = decodeBase64Bytes(rawPigment);
    if (bytes.byteLength !== count * 3) {
      throw new Error('This .clai file has incomplete pigment data.');
    }
    pigment = new Uint8Array(bytes);
  } else if (Array.isArray(rawPigment) || rawPigment instanceof Uint8Array) {
    if (rawPigment.length !== count * 3) {
      throw new Error('This .clai file has incomplete pigment data.');
    }
    pigment = new Uint8Array(count * 3);
    const isNormalizedFloat = Array.isArray(rawPigment) && rawPigment.some((v) => typeof v === 'number' && v > 0 && v < 1);
    for (let i = 0; i < count * 3; i++) {
      const c = Number(rawPigment[i]);
      if (!Number.isFinite(c)) throw new Error('This .clai file contains invalid pigment data.');
      pigment[i] = isNormalizedFloat ? Math.round(clamp(c, 0, 1) * 255) : Math.round(clamp(c, 0, 255));
    }
  } else {
    pigment = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      pigment[i * 3] = 237;
      pigment[i * 3 + 1] = 136;
      pigment[i * 3 + 2] = 87;
    }
  }

  return { ...grid, values, pigment };
}

function boundaryDistance(field, x, y, z) {
  const h = field.step;
  const o = field.origin;
  const s = field.size;
  const floorVal = field.encloseBoundary ? VOLUME_LIMITS.floor - y : o[1] + h - y;
  return Math.max(
    floorVal,
    o[0] + h - x,
    x - o[0] - (s[0] - 2) * h,
    o[2] + h - z,
    z - o[2] - (s[2] - 2) * h,
    y - o[1] - (s[1] - 2) * h,
  );
}

export function restoreVolume(decoded) {
  const [nx, ny, nz] = decoded.size;
  const nn = nx * ny;
  const values = new Float32Array(decoded.values);
  const pigment = new Uint8Array(decoded.pigment);
  const step = decoded.step;
  const [ox, oy, oz] = decoded.origin;

  for (let z = 0; z < nz; z++) {
    const pz = z * step + oz;
    for (let y = 0; y < ny; y++) {
      const py = y * step + oy;
      for (let x = 0; x < nx; x++) {
        const px = x * step + ox;
        const i = x + y * nx + z * nn;
        values[i] = safeSdf(Math.max(values[i], boundaryDistance(decoded, px, py, pz)));
      }
    }
  }

  const cx = Math.ceil((nx - 1) / 8);
  const cy = Math.ceil((ny - 1) / 8);
  const cz = Math.ceil((nz - 1) / 8);
  const offsets = [0, 1, nx, nx + 1, nn, nn + 1, nn + nx, nn + nx + 1];
  const edgeKinds = new Map([1, nx, nx + 1, nn, nn + 1, nn + nx, nn + nx + 1].map((v, idx) => [v, idx]));

  return {
    ...decoded,
    values,
    pigment,
    chunks: [cx, cy, cz],
    dirty: new Uint8Array(cx * cy * cz).fill(1),
    active: new Uint8Array(cx * cy * cz),
    offsets,
    edgeKinds,
    edgeIndex: new Int32Array(nx * ny * nz * 7).fill(-1),
  };
}

export function meshVolume(field) {
  const [nx, ny, nz] = field.size;
  const nn = nx * ny;
  const totalSamples = nx * ny * nz;
  const [cxCount, cyCount, czCount] = field.chunks;
  const { offsets, edgeKinds } = field;
  const f = field.values;
  const pigment = field.pigment;
  const edges = field.edgeIndex;
  edges.fill(-1);

  const step = field.step;
  const [ox, oy, oz] = field.origin;

  const positions = [];
  const colors = [];
  const normals = [];
  const indices = [];

  const sampleClamped = (idx) => f[clamp(idx, 0, totalSamples - 1)];

  const vertex = (base, a, b) => {
    const ia = base + offsets[a];
    const ib = base + offsets[b];
    const kind = edgeKinds.get(ib - ia);
    const key = ia * 7 + kind;
    const cached = edges[key];
    if (cached >= 0) return cached;

    const fa = f[ia];
    const fb = f[ib];
    const t = clamp(fa / (fa - fb), 0.00001, 0.99999);
    const az = Math.floor(ia / nn);
    const ay = Math.floor((ia - az * nn) / nx);
    const ax = ia % nx;
    const bz = Math.floor(ib / nn);
    const by = Math.floor((ib - bz * nn) / nx);
    const bx = ib % nx;

    const index = positions.length / 3;
    edges[key] = index;
    positions.push(
      (ax + (bx - ax) * t) * step + ox,
      (ay + (by - ay) * t) * step + oy,
      (az + (bz - az) * t) * step + oz,
    );

    for (let k = 0; k < 3; k++) {
      const ca = pigment[ia * 3 + k];
      const cb = pigment[ib * 3 + k];
      colors.push((ca + (cb - ca) * t) / 255);
    }

    const gx = (sampleClamped(ia + 1) - sampleClamped(ia - 1)) * (1 - t) + (sampleClamped(ib + 1) - sampleClamped(ib - 1)) * t;
    const gy = (sampleClamped(ia + nx) - sampleClamped(ia - nx)) * (1 - t) + (sampleClamped(ib + nx) - sampleClamped(ib - nx)) * t;
    const gz = (sampleClamped(ia + nn) - sampleClamped(ia - nn)) * (1 - t) + (sampleClamped(ib + nn) - sampleClamped(ib - nn)) * t;
    const length = Math.hypot(gx, gy, gz) || 1;
    normals.push(gx / length, gy / length, gz / length);
    return index;
  };

  for (let cz = 0; cz < czCount; cz++) {
    const zStart = cz * 8;
    const zCellEnd = Math.min(nz - 1, zStart + 8);
    const zSampleEnd = Math.min(nz - 1, zStart + 8);
    for (let cy = 0; cy < cyCount; cy++) {
      const yStart = cy * 8;
      const yCellEnd = Math.min(ny - 1, yStart + 8);
      const ySampleEnd = Math.min(ny - 1, yStart + 8);
      for (let cx = 0; cx < cxCount; cx++) {
        const xStart = cx * 8;
        const xCellEnd = Math.min(nx - 1, xStart + 8);
        const xSampleEnd = Math.min(nx - 1, xStart + 8);
        const chunk = cx + cy * cxCount + cz * cxCount * cyCount;

        if (field.dirty[chunk]) {
          let negative = false;
          let positive = false;
          for (let z = zStart; z <= zSampleEnd && !(negative && positive); z++) {
            for (let y = yStart; y <= ySampleEnd && !(negative && positive); y++) {
              for (let x = xStart; x <= xSampleEnd; x++) {
                const val = f[x + y * nx + z * nn];
                negative = negative || val < 0;
                positive = positive || val >= 0;
                if (negative && positive) break;
              }
            }
          }
          field.active[chunk] = Number(negative && positive);
          field.dirty[chunk] = 0;
        }
        if (!field.active[chunk]) continue;

        for (let z = zStart; z < zCellEnd; z++) {
          for (let y = yStart; y < yCellEnd; y++) {
            for (let x = xStart; x < xCellEnd; x++) {
              const base = x + y * nx + z * nn;
              let mask = 0;
              for (let k = 0; k < 8; k++) {
                if (f[base + offsets[k]] < 0) mask |= 1 << k;
              }
              if (mask === 0 || mask === 255) continue;
              for (const [a, b] of CASES[mask]) {
                indices.push(vertex(base, a, b));
              }
              if (
                positions.length / 3 > VOLUME_LIMITS.maxVertices ||
                indices.length / 3 > VOLUME_LIMITS.maxTriangles
              ) {
                throw new Error('This .clai sculpture exceeds the maximum vertex/triangle complexity limit.');
              }
            }
          }
        }
      }
    }
  }

  return {
    name: 'Clay',
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}

function computeSmoothNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 1e-12) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }
  return normals;
}

function parseFallbackColorRgb(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.floor(raw) & 0xffffff;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    const hex6 = s.match(/^#([0-9a-f]{6})$/i);
    if (hex6) {
      const n = parseInt(hex6[1], 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }
    const hex3 = s.match(/^#([0-9a-f]{3})$/i);
    if (hex3) {
      const [r, g, b] = hex3[1].split('').map((ch) => parseInt(ch + ch, 16) / 255);
      return [r, g, b];
    }
  }
  if (finite3(raw)) {
    return [clamp(raw[0], 0, 1), clamp(raw[1], 0, 1), clamp(raw[2], 0, 1)];
  }
  return [237 / 255, 136 / 255, 87 / 255];
}

function eulerXyzToQuaternion(rx, ry, rz) {
  const c1 = Math.cos(rx / 2);
  const c2 = Math.cos(ry / 2);
  const c3 = Math.cos(rz / 2);
  const s1 = Math.sin(rx / 2);
  const s2 = Math.sin(ry / 2);
  const s3 = Math.sin(rz / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

function buildLegacyClaiMesh(rawMesh, index) {
  if (!rawMesh || typeof rawMesh !== 'object') {
    throw new Error('This .clai file has an invalid mesh entry.');
  }
  const rawPos = Array.isArray(rawMesh.positions)
    ? rawMesh.positions
    : Array.isArray(rawMesh.position) && rawMesh.position.length >= 9
      ? rawMesh.position
      : null;
  if (!rawPos || rawPos.length < 9 || rawPos.length % 3 !== 0) {
    throw new Error('This .clai file has an incomplete clay surface.');
  }
  const vertexCount = rawPos.length / 3;
  if (vertexCount > 120_000) {
    throw new Error('This .clai mesh exceeds the maximum vertex limit.');
  }

  const positions = new Float32Array(rawPos.length);
  for (let i = 0; i < rawPos.length; i++) {
    const v = Number(rawPos[i]);
    if (!Number.isFinite(v) || Math.abs(v) > 200) {
      throw new Error('This .clai file contains invalid vertex coordinates.');
    }
    positions[i] = v;
  }

  let indices;
  const rawIdx = Array.isArray(rawMesh.indices) ? rawMesh.indices : Array.isArray(rawMesh.index) ? rawMesh.index : null;
  if (rawIdx) {
    if (rawIdx.length < 3 || rawIdx.length % 3 !== 0 || rawIdx.length > 600_000) {
      throw new Error('This .clai file has invalid triangle indices.');
    }
    indices = new Uint32Array(rawIdx.length);
    for (let i = 0; i < rawIdx.length; i++) {
      const idx = Number(rawIdx[i]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
        throw new Error('This .clai file contains out-of-range triangle indices.');
      }
      indices[i] = idx;
    }
  } else {
    if (vertexCount % 3 !== 0) {
      throw new Error('Non-indexed .clai mesh must have a multiple of 3 vertices.');
    }
    indices = new Uint32Array(vertexCount);
    for (let i = 0; i < vertexCount; i++) indices[i] = i;
  }

  let normals;
  const rawNorm = Array.isArray(rawMesh.normals) ? rawMesh.normals : Array.isArray(rawMesh.normal) ? rawMesh.normal : null;
  if (rawNorm && rawNorm.length === vertexCount * 3 && rawNorm.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    normals = new Float32Array(vertexCount * 3);
    for (let i = 0; i < normals.length; i += 3) {
      const nx = Number(rawNorm[i]);
      const ny = Number(rawNorm[i + 1]);
      const nz = Number(rawNorm[i + 2]);
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        normals[i] = nx / len;
        normals[i + 1] = ny / len;
        normals[i + 2] = nz / len;
      } else {
        normals[i] = 0;
        normals[i + 1] = 1;
        normals[i + 2] = 0;
      }
    }
  } else {
    normals = computeSmoothNormals(positions, indices);
  }

  const colors = new Float32Array(vertexCount * 3);
  const rawCol = Array.isArray(rawMesh.colors)
    ? rawMesh.colors
    : Array.isArray(rawMesh.color) && rawMesh.color.length >= vertexCount * 3
      ? rawMesh.color
      : null;

  if (rawCol && (rawCol.length === vertexCount * 3 || rawCol.length === vertexCount * 4)) {
    const stride = rawCol.length === vertexCount * 4 ? 4 : 3;
    for (let v = 0; v < vertexCount; v++) {
      const r = Number(rawCol[v * stride]);
      const g = Number(rawCol[v * stride + 1]);
      const b = Number(rawCol[v * stride + 2]);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        throw new Error('This .clai file contains invalid vertex colors.');
      }
      colors[v * 3] = clamp(r, 0, 1);
      colors[v * 3 + 1] = clamp(g, 0, 1);
      colors[v * 3 + 2] = clamp(b, 0, 1);
    }
  } else {
    const [fr, fg, fb] = parseFallbackColorRgb(rawMesh.color);
    for (let v = 0; v < vertexCount; v++) {
      colors[v * 3] = fr;
      colors[v * 3 + 1] = fg;
      colors[v * 3 + 2] = fb;
    }
  }

  const entry = {
    name: typeof rawMesh.name === 'string' && rawMesh.name.trim() ? rawMesh.name.trim().slice(0, 60) : `Clay_${index + 1}`,
    positions,
    normals,
    colors,
    indices,
  };

  const nodePos =
    Array.isArray(rawMesh.positions) && finite3(rawMesh.position)
      ? rawMesh.position
      : finite3(rawMesh.translation)
        ? rawMesh.translation
        : null;
  if (nodePos) entry.translation = [nodePos[0], nodePos[1], nodePos[2]];

  if (finite3(rawMesh.rotation)) {
    entry.rotation = eulerXyzToQuaternion(rawMesh.rotation[0], rawMesh.rotation[1], rawMesh.rotation[2]);
  } else if (
    Array.isArray(rawMesh.rotation) &&
    rawMesh.rotation.length === 4 &&
    rawMesh.rotation.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    entry.rotation = [rawMesh.rotation[0], rawMesh.rotation[1], rawMesh.rotation[2], rawMesh.rotation[3]];
  }

  if (typeof rawMesh.scale === 'number' && Number.isFinite(rawMesh.scale) && rawMesh.scale > 0) {
    entry.scale = [rawMesh.scale, rawMesh.scale, rawMesh.scale];
  } else if (finite3(rawMesh.scale)) {
    entry.scale = [rawMesh.scale[0], rawMesh.scale[1], rawMesh.scale[2]];
  }

  return entry;
}

export function parseClaiSnapshot(bytes) {
  const u8 = toUint8View(bytes);
  if (!u8 || u8.byteLength === 0) {
    throw new Error('This .clai file is empty.');
  }
  if (u8.byteLength > MAX_CLAI_BYTES) {
    throw new Error('This .clai file exceeds the 25 MB limit.');
  }

  let data;
  try {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(u8);
    data = JSON.parse(text);
  } catch {
    throw new Error('This .clai file is not valid JSON.');
  }

  if (!data || typeof data !== 'object') {
    throw new Error('This file is not a valid .clai creation.');
  }
  if (data.format !== 'clai') {
    throw new Error('This JSON file is not a .clai sculpture (expected format: "clai").');
  }

  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 60) : 'Clay';

  if (data.version === 3 || (data.volume && typeof data.volume === 'object')) {
    const surface = meshVolume(restoreVolume(decodeVolume(data.volume)));
    if (surface.positions.length < 9 || surface.indices.length < 3) {
      throw new Error('This .clai sculpture has 0 triangles — sculpt some clay before importing.');
    }
    return { name, meshes: [surface] };
  }

  if ((data.version === 1 || data.version === 2 || data.version === undefined) && Array.isArray(data.meshes)) {
    if (data.meshes.length === 0 || data.meshes.length > 64) {
      throw new Error('This .clai sculpture has no valid meshes.');
    }
    const meshes = [];
    let totalVertices = 0;
    let totalTriangles = 0;
    for (let i = 0; i < data.meshes.length; i++) {
      const m = buildLegacyClaiMesh(data.meshes[i], i);
      totalVertices += m.positions.length / 3;
      totalTriangles += Math.floor(m.indices.length / 3);
      if (totalVertices > 200_000) {
        throw new Error('This .clai sculpture exceeds the maximum vertex budget.');
      }
      meshes.push(m);
    }
    if (totalVertices === 0 || totalTriangles === 0) {
      throw new Error('This .clai sculpture has 0 triangles.');
    }
    return { name, meshes };
  }

  throw new Error(`Unsupported .clai version (${String(data.version ?? 'unknown')}).`);
}

export function encodeSnapshotToGlb(snapshot) {
  const sourceMeshes = (snapshot?.meshes || []).filter((m) => m && m.positions?.length >= 9 && m.indices?.length >= 3);
  if (!sourceMeshes.length) {
    throw new Error('This .clai sculpture has 0 triangles.');
  }

  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const binChunks = [];
  let binLength = 0;

  const pushBuffer = (typedArray, target) => {
    const byteOffset = binLength;
    const byteLength = typedArray.byteLength;
    const viewIndex = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength, target });
    binChunks.push(new Uint8Array(typedArray.buffer, typedArray.byteOffset, byteLength));
    binLength += byteLength;
    const pad = (4 - (byteLength & 3)) & 3;
    if (pad) {
      binChunks.push(new Uint8Array(pad));
      binLength += pad;
    }
    return viewIndex;
  };

  for (const m of sourceMeshes) {
    const vertexCount = Math.floor(m.positions.length / 3);
    const indexCount = Math.floor(m.indices.length / 3) * 3;
    const posArr = new Float32Array(vertexCount * 3);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let i = 0; i < posArr.length; i += 3) {
      const x = Math.fround(Number.isFinite(m.positions[i]) ? m.positions[i] : 0);
      const y = Math.fround(Number.isFinite(m.positions[i + 1]) ? m.positions[i + 1] : 0);
      const z = Math.fround(Number.isFinite(m.positions[i + 2]) ? m.positions[i + 2] : 0);
      posArr[i] = x; posArr[i + 1] = y; posArr[i + 2] = z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    const normArr = new Float32Array(vertexCount * 3);
    if (m.normals && m.normals.length === vertexCount * 3) {
      for (let i = 0; i < normArr.length; i += 3) {
        const nx = Number.isFinite(m.normals[i]) ? m.normals[i] : 0;
        const ny = Number.isFinite(m.normals[i + 1]) ? m.normals[i + 1] : 1;
        const nz = Number.isFinite(m.normals[i + 2]) ? m.normals[i + 2] : 0;
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-12) {
          normArr[i] = nx / len;
          normArr[i + 1] = ny / len;
          normArr[i + 2] = nz / len;
        } else {
          normArr[i] = 0;
          normArr[i + 1] = 1;
          normArr[i + 2] = 0;
        }
      }
    } else {
      normArr.set(computeSmoothNormals(posArr, m.indices));
    }

    const colArr = new Float32Array(vertexCount * 3);
    for (let i = 0; i < colArr.length; i += 3) {
      colArr[i] = m.colors && Number.isFinite(m.colors[i]) ? clamp(m.colors[i], 0, 1) : 0.93;
      colArr[i + 1] = m.colors && Number.isFinite(m.colors[i + 1]) ? clamp(m.colors[i + 1], 0, 1) : 0.53;
      colArr[i + 2] = m.colors && Number.isFinite(m.colors[i + 2]) ? clamp(m.colors[i + 2], 0, 1) : 0.34;
    }

    const useU32 = vertexCount > 65535;
    const idxArr = useU32 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    for (let i = 0; i < indexCount; i++) idxArr[i] = m.indices[i];

    const posView = pushBuffer(posArr, 34962);
    const normView = pushBuffer(normArr, 34962);
    const colView = pushBuffer(colArr, 34962);
    const idxView = pushBuffer(idxArr, 34963);

    const posAcc = accessors.length;
    accessors.push({ bufferView: posView, componentType: 5126, count: vertexCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normView, componentType: 5126, count: vertexCount, type: 'VEC3' });
    const colAcc = accessors.length;
    accessors.push({ bufferView: colView, componentType: 5126, count: vertexCount, type: 'VEC3' });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxView, componentType: useU32 ? 5125 : 5123, count: indexCount, type: 'SCALAR' });

    const partName = String(m.name || 'Clay');
    const meshIndex = meshes.length;
    meshes.push({
      name: partName,
      primitives: [{ attributes: { POSITION: posAcc, NORMAL: normAcc, COLOR_0: colAcc }, indices: idxAcc, material: 0, mode: 4 }],
    });

    const node = { name: partName, mesh: meshIndex };
    if (m.translation) node.translation = m.translation;
    if (m.rotation) node.rotation = m.rotation;
    if (m.scale) node.scale = m.scale;
    nodes.push(node);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'Soulcode-clai-loader' },
    scene: 0,
    scenes: [{ name: String(snapshot?.name || 'Clay'), nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials: [{ name: 'Clay', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.79 }, doubleSided: false }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength & 3)) & 3;
  const jsonChunkLength = jsonBytes.byteLength + jsonPad;
  const totalLength = 12 + 8 + jsonChunkLength + 8 + binLength;
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonChunkLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20;
  const binHeader = 20 + jsonChunkLength;
  view.setUint32(binHeader, binLength, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);
  let cursor = binHeader + 8;
  for (const chunk of binChunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

export function convertClaiBytesToGlb(bytes) {
  return encodeSnapshotToGlb(parseClaiSnapshot(bytes));
}
