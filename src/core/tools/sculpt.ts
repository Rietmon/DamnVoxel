import { FACE_NORMALS, type Vec3i } from '../coords';
import { cellsOperation, colouredCellsOperation, type Operation } from '../operation';
import { invertOrientation, orientCell } from '../orientation';
import type { VolumeReader } from '../volume';
import { type Pattern, UP_TO_FACE } from './stamp-tool';

/**
 * Sculpting: reshape the surface inside a ball instead of placing
 * voxels one by one. Every mode reads the model as it was before the stroke, so one stroke is
 * one layer however long the pointer lingers.
 */

export type SculptMode =
  | 'grow'
  | 'erode'
  | 'smooth'
  | 'bumps'
  | 'flatten'
  | 'bridge'
  | 'press'
  | 'texture';
/** Which way growing and eroding go: along the face normal, straight up, or out of every side. */
export type SculptDirection = 'normal' | 'up' | 'all';

export const SCULPT_TITLES: Record<SculptMode, string> = {
  grow: 'Grow',
  erode: 'Erode',
  smooth: 'Smooth',
  bumps: 'Bumps',
  flatten: 'Flatten',
  bridge: 'Close gaps',
  press: 'Press flat',
  texture: 'Texture',
};

export const SCULPT_TIPS: Record<SculptMode, string> = {
  grow: 'Adds a layer on the surface',
  erode: 'Takes a layer off the surface',
  smooth: 'Takes lonely voxels away and fills dents',
  bumps: 'Scatters bumps over the surface',
  flatten: 'Levels the surface to the layer where the stroke began: cuts and fills',
  bridge: 'Fills cracks, holes and gaps narrower than the brush',
  press: 'Presses what stands out into the layer where the stroke began; its colors stay there',
  texture: 'Covers the surface with the stamp, side by side; layers above the first stand out',
};

export interface SculptOptions {
  mode: SculptMode;
  /** Diameter of the ball in voxels. */
  size: number;
  direction: SculptDirection;
  /** Face of the first hit: its normal for 'normal', and the plane flatten levels to. */
  face: number;
  /** Flatten: the cell whose layer the surface is levelled to. */
  anchor: Vec3i;
  /** Colour for new voxels; null takes the colour of a neighbour. */
  color: number | null;
  /** Texture: the piece laid over the surface. */
  texture?: Pattern | null;
}

/** What a sculpt pass does: voxels to add (with colours), to recolour, and cells to empty. */
export interface SculptEdit {
  add: Operation;
  paint: Operation;
  erase: Operation;
  /** Changed cells, for an empty check. */
  count: number;
}

const UP = 2;

/** Cells of the ball around `center`, diameter `size`. */
function forBall(center: Vec3i, size: number, visit: (x: number, y: number, z: number) => void) {
  const r = Math.max(0.5, size / 2);
  const reach = Math.ceil(r);
  const r2 = r * r;
  for (let dz = -reach; dz <= reach; dz++)
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++)
        if (dx * dx + dy * dy + dz * dz <= r2)
          visit(center[0] + dx, center[1] + dy, center[2] + dz);
}

/** A colour of a filled face neighbour, or 0. */
function neighbourColor(v: VolumeReader, x: number, y: number, z: number): number {
  for (const [nx, ny, nz] of FACE_NORMALS) {
    const c = v.get(x + nx, y + ny, z + nz);
    if (c) return c;
  }
  return 0;
}

/** A cheap repeatable hash: the same cell always gets the same bump. */
function noise(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x100000000;
}

const axisOf = (n: Readonly<Vec3i>) => (n[0] ? 0 : n[1] ? 1 : 2);

/**
 * Fills the empty cells of the ball that have model on both sides along x, y or z, no further
 * apart than the ball is wide.
 */
function bridge(base: VolumeReader, center: Vec3i, o: SculptOptions, add: number[]): void {
  const r = Math.max(0.5, o.size / 2);
  const reach = Math.ceil(r);
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (let du = -reach; du <= reach; du++)
      for (let dv = -reach; dv <= reach; dv++) {
        const left = r * r - du * du - dv * dv;
        if (left < 0) continue;
        const half = Math.floor(Math.sqrt(left));
        const p: Vec3i = [0, 0, 0];
        p[u] = center[u]! + du;
        p[v] = center[v]! + dv;
        const at = (t: number) => {
          p[axis] = center[axis]! + t;
          return base.get(p[0], p[1], p[2]);
        };
        let wall = Number.NEGATIVE_INFINITY;
        let wallColor = 0;
        // The walls themselves may stand outside the ball.
        for (let t = -half - o.size; t <= half + o.size; t++) {
          const c = at(t);
          if (!c) continue;
          const gap = t - wall - 1;
          if (gap > 0 && gap <= o.size)
            for (let k = Math.max(wall + 1, -half); k <= Math.min(t - 1, half); k++) {
              p[axis] = center[axis]! + k;
              add.push(p[0], p[1], p[2], o.color ?? (k - wall <= t - k ? wallColor : c));
            }
          wall = t;
          wallColor = c;
        }
      }
  }
}

/**
 * Presses what stands on the anchor's layer into it, column by column: the column goes, its top
 * colour stays in the layer. What is taller than the brush is wide stays whole.
 */
function press(
  base: VolumeReader,
  center: Vec3i,
  o: SculptOptions,
  out: { add: number[]; paint: number[]; erase: number[] },
): void {
  const n = FACE_NORMALS[o.face]!;
  const axis = axisOf(n);
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const r = Math.max(0.5, o.size / 2);
  const reach = Math.ceil(r);
  for (let du = -reach; du <= reach; du++)
    for (let dv = -reach; dv <= reach; dv++) {
      if (du * du + dv * dv > r * r) continue;
      const c: Vec3i = [0, 0, 0];
      c[axis] = o.anchor[axis]!;
      c[u] = center[u]! + du;
      c[v] = center[v]! + dv;
      const at = (k: number) => base.get(c[0] + n[0] * k, c[1] + n[1] * k, c[2] + n[2] * k);
      let top = 0;
      while (top <= o.size && at(top + 1)) top++;
      if (top === 0 || top > o.size) continue;
      for (let k = 1; k <= top; k++)
        out.erase.push(c[0] + n[0] * k, c[1] + n[1] * k, c[2] + n[2] * k);
      (at(0) ? out.paint : out.add).push(c[0], c[1], c[2], o.color ?? at(top));
    }
}

/** A piece as a tile: the colour of any cell of the endless pattern, layer 0 at the bottom. */
interface Tile {
  height: number;
  get(x: number, layer: number, z: number): number;
}

const tiles = new WeakMap<Pattern, Tile>();
const mod = (a: number, b: number) => ((a % b) + b) % b;
/** A texture stands out by no more than this many voxels. */
const MAX_RELIEF = 64;

function tileOf(pattern: Pattern): Tile {
  const known = tiles.get(pattern);
  if (known) return known;
  const [w, h, d] = pattern.size;
  const height = Math.min(h, MAX_RELIEF);
  const cells = new Uint16Array(w * height * d);
  const c = pattern.cells;
  for (let i = 0; i < c.length; i += 4)
    if (c[i + 1]! < height)
      cells[mod(c[i]!, w) + w * (mod(c[i + 2]!, d) + d * c[i + 1]!)] = c[i + 3]!;
  const tile: Tile = {
    height,
    get: (x, layer, z) => cells[mod(x, w) + w * (mod(z, d) + d * layer)]!,
  };
  tiles.set(pattern, tile);
  return tile;
}

/** One sculpt pass inside the ball around `center`, read from `base`. */
export function sculpt(base: VolumeReader, center: Vec3i, o: SculptOptions): SculptEdit {
  const add: number[] = [];
  const paint: number[] = [];
  const erase: number[] = [];
  const done = (): SculptEdit => ({
    add: colouredCellsOperation('add', add),
    paint: colouredCellsOperation('paint', paint),
    erase: cellsOperation('erase', 0, erase),
    count: (add.length + paint.length) / 4 + erase.length / 3,
  });
  if (o.mode === 'bridge') {
    bridge(base, center, o, add);
    return done();
  }
  if (o.mode === 'press') {
    press(base, center, o, { add, paint, erase });
    return done();
  }
  const tile = o.mode === 'texture' && o.texture ? tileOf(o.texture) : null;
  if (o.mode === 'texture' && !tile) return done();
  const lay = invertOrientation(UP_TO_FACE[o.face]!);
  const dirs: readonly Readonly<Vec3i>[] =
    o.direction === 'all' ? FACE_NORMALS : [FACE_NORMALS[o.direction === 'up' ? UP : o.face]!];
  const colorFor = (x: number, y: number, z: number) => o.color ?? neighbourColor(base, x, y, z);
  forBall(center, o.size, (x, y, z) => {
    const v = base.get(x, y, z);
    switch (o.mode) {
      case 'grow':
      case 'bumps': {
        // An empty cell resting on the surface: its neighbour against the direction is filled.
        if (v) return;
        const rests = dirs.some(([dx, dy, dz]) => base.get(x - dx, y - dy, z - dz) !== 0);
        if (!rests || (o.mode === 'bumps' && noise(x, y, z) > 0.3)) return;
        const c = colorFor(x, y, z);
        if (c) add.push(x, y, z, c);
        return;
      }
      case 'erode': {
        // A filled cell open to the direction.
        if (!v) return;
        if (dirs.some(([dx, dy, dz]) => base.get(x + dx, y + dy, z + dz) === 0))
          erase.push(x, y, z);
        return;
      }
      case 'smooth': {
        // A 3³ vote: lonely voxels go, deep dents fill.
        let filled = 0;
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++)
              if ((dx || dy || dz) && base.get(x + dx, y + dy, z + dz)) filled++;
        if (v && filled <= 9) erase.push(x, y, z);
        else if (!v && filled >= 17) {
          const c = colorFor(x, y, z);
          if (c) add.push(x, y, z, c);
        }
        return;
      }
      case 'flatten': {
        // Level to the anchor's layer along the face normal: cut what stands above it, fill
        // what lies below it under the surface.
        const n = FACE_NORMALS[o.face]!;
        const axis = axisOf(n);
        const sign = n[axis]!;
        const height = ([x, y, z][axis]! - o.anchor[axis]!) * sign;
        if (height > 0 && v) erase.push(x, y, z);
        else if (height <= 0 && !v) {
          // Fill a dent: only above model further down the same column, so flattening never
          // builds floating slabs.
          const reach = Math.ceil(o.size);
          for (let k = 1; k <= reach; k++) {
            const below = base.get(x - n[0] * k, y - n[1] * k, z - n[2] * k);
            if (!below) continue;
            add.push(x, y, z, o.color ?? below);
            break;
          }
        }
        return;
      }
      case 'texture': {
        // The bottom layer of the piece lies in the surface, the others stand on it.
        const n = FACE_NORMALS[o.face]!;
        if (!v || !tile || base.get(x + n[0], y + n[1], z + n[2])) return;
        const [u, , w] = orientCell(lay, x, y, z);
        const skin = tile.get(u, 0, w);
        if (skin) paint.push(x, y, z, skin);
        for (let k = 1; k < tile.height; k++) {
          const c = tile.get(u, k, w);
          if (c) add.push(x + n[0] * k, y + n[1] * k, z + n[2] * k, c);
        }
        return;
      }
    }
  });
  return done();
}
