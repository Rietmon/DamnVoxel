/**
 * Smooth surface: the faces of the voxels with their corners relaxed. Every corner of a visible
 * face is one shared vertex; a few times over it moves to the middle of its neighbours along the
 * surface, never leaving its own half of a voxel. Flat walls stay flat, steps become slopes and
 * edges round off, while the surface stays closed and thin parts stay there.
 *
 * Works on a block of cells with a shell around it. What a vertex does depends only on cells at
 * most SMOOTH_PAD away and on offsets from its corner, so blocks next to each other agree on
 * their shared vertices bit for bit. A pure function over typed arrays, for workers and export.
 */

const STEPS = 4;
/** Cells of shell on each side of a block. */
export const SMOOTH_PAD = 8;
const CORE = 32;
const SIZE = CORE + SMOOTH_PAD * 2;
export const SMOOTH_VOLUME = SIZE * SIZE * SIZE;

/** How far a corner may go, in voxels; into a part one voxel thick only a little. */
const REACH = 0.45;
const REACH_THIN = 0.15;

/** Index of a cell or corner, each coordinate −SMOOTH_PAD … 32 + SMOOTH_PAD − 1. */
export function smoothIndex(x: number, y: number, z: number): number {
  return x + SMOOTH_PAD + (y + SMOOTH_PAD) * SIZE + (z + SMOOTH_PAD) * SIZE * SIZE;
}

const STRIDE = [1, SIZE, SIZE * SIZE] as const;

/** Offsets from the corner at the low side of the cell with the same index: x, y, z each. */
const offsets = new Float32Array(SMOOTH_VOLUME * 3);
const next = new Float32Array(SMOOTH_VOLUME * 3);
const normals = new Float32Array(SMOOTH_VOLUME * 3);
/** Bounds of every offset: down and up on each axis. */
const limits = new Float32Array(SMOOTH_VOLUME * 6);
/** Bits 0…5: the surface goes on along −x, +x, −y, +y, −z, +z. */
const links = new Uint8Array(SMOOTH_VOLUME);
const active = new Int32Array(SMOOTH_VOLUME);

/** A visible face: its direction (0…5 = ±x, ±y, ±z), colour and four corner indices. */
export type SmoothFace = (
  face: number,
  color: number,
  corners: readonly [number, number, number, number],
) => void;

/** Offset of a corner from its lattice point, and its normal, after `smoothBlock`. */
export const smoothOffsets: ArrayLike<number> = offsets;
export const smoothNormals: ArrayLike<number> = normals;

/** Relaxes a block and visits the visible faces of its core cells (0…31 on each axis). */
export function smoothBlock(cells: Uint16Array, visit: SmoothFace): void {
  const [sx, sy, sz] = STRIDE;
  let count = 0;
  // Corners with all eight cells and the ones behind them known.
  for (let z = 2; z < SIZE - 1; z++)
    for (let y = 2; y < SIZE - 1; y++) {
      const row = y * sy + z * sz;
      for (let x = 2; x < SIZE - 1; x++) {
        const i = x + row;
        const a = cells[i - sx - sy - sz] !== 0;
        const b = cells[i - sy - sz] !== 0;
        const c = cells[i - sx - sz] !== 0;
        const d = cells[i - sz] !== 0;
        const e = cells[i - sx - sy] !== 0;
        const f = cells[i - sy] !== 0;
        const g = cells[i - sx] !== 0;
        const h = cells[i] !== 0;
        const sum = +a + +b + +c + +d + +e + +f + +g + +h;
        if (sum === 0 || sum === 8) {
          links[i] = 0;
          continue;
        }
        const mixed = (p: boolean, q: boolean, r: boolean, s: boolean) =>
          !(p === q && q === r && r === s);
        links[i] =
          +mixed(a, c, e, g) |
          (+mixed(b, d, f, h) << 1) |
          (+mixed(a, b, e, f) << 2) |
          (+mixed(c, d, g, h) << 3) |
          (+mixed(a, b, c, d) << 4) |
          (+mixed(e, f, g, h) << 5);
        active[count++] = i;
        offsets.fill(0, i * 3, i * 3 + 3);
        normals.fill(0, i * 3, i * 3 + 3);
        for (let axis = 0; axis < 3; axis++) {
          const s = STRIDE[axis]!;
          const u = STRIDE[(axis + 1) % 3]!;
          const v = STRIDE[(axis + 2) % 3]!;
          let down = REACH;
          let up = REACH;
          for (const o of [0, u, v, u + v]) {
            if (cells[i - s - o] !== 0 && cells[i - 2 * s - o] === 0) down = REACH_THIN;
            if (cells[i - o] !== 0 && cells[i + s - o] === 0) up = REACH_THIN;
          }
          limits[i * 6 + axis * 2] = -down;
          limits[i * 6 + axis * 2 + 1] = up;
        }
      }
    }

  for (let step = 0; step < STEPS; step++) {
    for (let k = 0; k < count; k++) {
      const i = active[k]!;
      const link = links[i]!;
      let x = 0;
      let y = 0;
      let z = 0;
      let n = 0;
      for (let dir = 0; dir < 6; dir++) {
        if (!(link & (1 << dir))) continue;
        const axis = dir >> 1;
        const j = (i + (dir & 1 ? STRIDE[axis]! : -STRIDE[axis]!)) * 3;
        const by = dir & 1 ? 1 : -1;
        x += offsets[j]! + (axis === 0 ? by : 0);
        y += offsets[j + 1]! + (axis === 1 ? by : 0);
        z += offsets[j + 2]! + (axis === 2 ? by : 0);
        n++;
      }
      const to = [x / n, y / n, z / n];
      for (let axis = 0; axis < 3; axis++)
        next[i * 3 + axis] = Math.min(
          limits[i * 6 + axis * 2 + 1]!,
          Math.max(limits[i * 6 + axis * 2]!, to[axis]!),
        );
    }
    for (let k = 0; k < count; k++) {
      const j = active[k]! * 3;
      offsets[j] = next[j]!;
      offsets[j + 1] = next[j + 1]!;
      offsets[j + 2] = next[j + 2]!;
    }
  }

  // Normals: every face around a corner adds its own, by area. One shell of cells is enough.
  const u = [0, 0, 0];
  const v = [0, 0, 0];
  eachFace(cells, -1, CORE + 1, (face, _color, q) => {
    const at = CORNER_STEPS[face]!;
    for (let a = 0; a < 3; a++) {
      const o = (c: number) => at[c]![a]! + offsets[q[c]! * 3 + a]!;
      u[a] = o(2) - o(0);
      v[a] = o(3) - o(1);
    }
    for (let a = 0; a < 3; a++) {
      const [b, c] = [(a + 1) % 3, (a + 2) % 3];
      const n = u[b]! * v[c]! - u[c]! * v[b]!;
      for (let k = 0; k < 4; k++) normals[q[k]! * 3 + a] = normals[q[k]! * 3 + a]! + n;
    }
  });
  for (let k = 0; k < count; k++) {
    const j = active[k]! * 3;
    const len = Math.hypot(normals[j]!, normals[j + 1]!, normals[j + 2]!) || 1;
    for (let a = 0; a < 3; a++) normals[j + a] = normals[j + a]! / len;
  }
  eachFace(cells, 0, CORE, visit);
}

/** Corners of a face in (u, v), counter-clockwise from outside (as in the mesher). */
const CORNERS = [
  [0, 0, 1, 0, 1, 1, 0, 1],
  [0, 0, 0, 1, 1, 1, 1, 0],
] as const;

/** Where corner `c` of a face is from the cell's low corner. */
function cornerSteps(face: number, c: number): [number, number, number] {
  const a = face >> 1;
  const uv = CORNERS[face & 1]!;
  const out: [number, number, number] = [0, 0, 0];
  out[a] = 1 - (face & 1);
  out[(a + 1) % 3] = uv[c * 2]!;
  out[(a + 2) % 3] = uv[c * 2 + 1]!;
  return out;
}
const CORNER_STEPS = Array.from({ length: 6 }, (_, face) =>
  [0, 1, 2, 3].map((c) => cornerSteps(face, c)),
);
const CORNER_OFFSETS = CORNER_STEPS.map((corners) =>
  corners.map((p) => p[0] * STRIDE[0] + p[1] * STRIDE[1] + p[2] * STRIDE[2]),
);

function eachFace(cells: Uint16Array, from: number, to: number, visit: SmoothFace): void {
  const q: [number, number, number, number] = [0, 0, 0, 0];
  for (let z = from; z < to; z++)
    for (let y = from; y < to; y++) {
      const row = smoothIndex(0, y, z);
      for (let x = from; x < to; x++) {
        const i = row + x;
        const color = cells[i]!;
        if (color === 0) continue;
        for (let face = 0; face < 6; face++) {
          const s = STRIDE[face >> 1]!;
          if (cells[face & 1 ? i - s : i + s] !== 0) continue;
          const c = CORNER_OFFSETS[face]!;
          for (let k = 0; k < 4; k++) q[k] = i + c[k]!;
          visit(face, color, q);
        }
      }
    }
}

/** Fixed point of the packed mesh: positions in 1/30 of a voxel from half a voxel outside. */
export const SMOOTH_UNIT = 30;

/**
 * The block as packed vertices for the view, in the buffers of the plain mesher (two words each):
 * word 0 — x, y, z by 10 bits in 1/30 voxel from −0.5; word 1 — colour in 16 bits, the normal as
 * an octahedron in 8 + 8. Returns the number of quads.
 */
export function meshSmooth(cells: Uint16Array, out: Uint32Array): number {
  let quads = 0;
  smoothBlock(cells, (_face, color, corners) => {
    for (let c = 0; c < 4; c++) {
      const i = corners[c]!;
      const at = [i % SIZE, Math.floor(i / SIZE) % SIZE, Math.floor(i / (SIZE * SIZE))];
      let word = 0;
      for (let a = 0; a < 3; a++) {
        const v = at[a]! - SMOOTH_PAD + offsets[i * 3 + a]! + 0.5;
        word |= Math.round(v * SMOOTH_UNIT) << (a * 10);
      }
      const w = (quads * 4 + c) * 2;
      out[w] = word;
      out[w + 1] =
        color | (packNormal(normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!) << 16);
    }
    quads++;
  });
  return quads;
}

function packNormal(x: number, y: number, z: number): number {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l;
  let v = y / l;
  if (z < 0) {
    const t = u;
    u = (1 - Math.abs(v)) * (u < 0 ? -1 : 1);
    v = (1 - Math.abs(t)) * (v < 0 ? -1 : 1);
  }
  // 0…254: the middle, 127, is exactly zero, so walls along the axes stay exact.
  return Math.round((u + 1) * 127) | (Math.round((v + 1) * 127) << 8);
}
