import { CHUNK_SIZE, CHUNK_VOLUME, FACE_NORMALS, faceAxis, keyX, keyY, keyZ } from '../coords';
import { colorDifference } from '../oklab';
import type { Palette } from '../palette';
import type { VoxelObject } from '../scene';
import { MASK_WORDS, SelectionMask } from '../selection';
import type { VolumeReader } from '../volume';
import type { Cell } from './shapes';

/** Projects an object-local point to viewport pixels; false when it is behind the camera. */
export type ScreenProjector = (x: number, y: number, z: number, out: [number, number]) => boolean;

/** Connected regions never grow past this many voxels (a click must stay fast). */
const MAX_CONNECTED = 4_000_000;

const dense = new Uint16Array(CHUNK_VOLUME);

function setBit(mask: Uint32Array, i: number): void {
  mask[i >>> 5] = mask[i >>> 5]! | (1 << (i & 31));
}

/** Filled voxels inside an inclusive cell box, chunk by chunk. */
export function boxRegion(object: VoxelObject, min: Cell, max: Cell): SelectionMask {
  const region = new SelectionMask();
  for (const [key, chunk] of object.volume.chunks()) {
    const ox = keyX(key) * CHUNK_SIZE;
    const oy = keyY(key) * CHUNK_SIZE;
    const oz = keyZ(key) * CHUNK_SIZE;
    const x0 = Math.max(min[0], ox) - ox;
    const y0 = Math.max(min[1], oy) - oy;
    const z0 = Math.max(min[2], oz) - oz;
    const x1 = Math.min(max[0], ox + CHUNK_SIZE - 1) - ox;
    const y1 = Math.min(max[1], oy + CHUNK_SIZE - 1) - oy;
    const z1 = Math.min(max[2], oz + CHUNK_SIZE - 1) - oz;
    if (x0 > x1 || y0 > y1 || z0 > z1) continue;
    chunk.decodeInto(dense);
    const mask = new Uint32Array(MASK_WORDS);
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = x | (y << 5) | (z << 10);
          if (dense[i] !== 0) setBit(mask, i);
        }
    region.putChunk(key, mask);
  }
  return region;
}

/**
 * Filled voxels whose centres project inside a screen shape, through the whole depth. Chunks
 * whose projected box misses the shape's screen box are skipped without looking inside.
 */
export function screenRegion(
  object: VoxelObject,
  project: ScreenProjector,
  inside: (x: number, y: number) => boolean,
  bounds: [number, number, number, number],
): SelectionMask {
  const region = new SelectionMask();
  const p: [number, number] = [0, 0];
  const [bx0, by0, bx1, by1] = bounds;
  for (const [key, chunk] of object.volume.chunks()) {
    const ox = keyX(key) * CHUNK_SIZE;
    const oy = keyY(key) * CHUNK_SIZE;
    const oz = keyZ(key) * CHUNK_SIZE;
    let sx0 = Infinity;
    let sy0 = Infinity;
    let sx1 = -Infinity;
    let sy1 = -Infinity;
    let behind = false;
    for (const cx of [ox, ox + CHUNK_SIZE])
      for (const cy of [oy, oy + CHUNK_SIZE])
        for (const cz of [oz, oz + CHUNK_SIZE]) {
          if (!project(cx, cy, cz, p)) behind = true;
          sx0 = Math.min(sx0, p[0]);
          sy0 = Math.min(sy0, p[1]);
          sx1 = Math.max(sx1, p[0]);
          sy1 = Math.max(sy1, p[1]);
        }
    // A chunk partly behind the camera is tested voxel by voxel.
    if (!behind && (sx1 < bx0 || sx0 > bx1 || sy1 < by0 || sy0 > by1)) continue;
    chunk.decodeInto(dense);
    const mask = new Uint32Array(MASK_WORDS);
    let any = false;
    for (let i = 0; i < CHUNK_VOLUME; i++) {
      if (dense[i] === 0) continue;
      if (!project(ox + (i & 31) + 0.5, oy + ((i >> 5) & 31) + 0.5, oz + (i >> 10) + 0.5, p))
        continue;
      if (inside(p[0], p[1])) {
        setBit(mask, i);
        any = true;
      }
    }
    if (any) region.putChunk(key, mask);
  }
  return region;
}

/** Point-in-polygon by ray crossing; the polygon is closed implicitly. */
export function insidePolygon(points: readonly [number, number][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export type RegionMode = 'volume' | 'face' | 'color';

/** The highest step the wand can be told to walk over, voxels. */
export const MAX_REGION_STEP = 32;

export interface RegionOptions {
  mode: RegionMode;
  /** Face: how high a step the region walks over. */
  step?: number;
  /** Colour: palette ids that count as the clicked colour. */
  colors?: ReadonlySet<number>;
}

/** The palette ids that look like `id`, within `tolerance` (core/oklab.ts, colorDifference). */
export function similarColors(palette: Palette, id: number, tolerance: number): Set<number> {
  const like = new Set([id]);
  if (tolerance <= 0) return like;
  const color = palette.color(id);
  for (const other of palette.displayOrder())
    if (colorDifference(palette.color(other), color) <= tolerance) like.add(other);
  return like;
}

/**
 * The face around a surface voxel that goes on over steps up to `step` high: stairs, ramps and
 * bumpy ground. Each way leads to the surface cell of the next column that is nearest in height.
 */
function steppedFace(volume: VolumeReader, seed: Cell, face: number, step: number): SelectionMask {
  const region = new SelectionMask();
  const n = FACE_NORMALS[face]!;
  const axis = faceAxis(face);
  const filled = (c: readonly number[], up: number) =>
    volume.get(c[0]! + n[0] * up, c[1]! + n[1] * up, c[2]! + n[2] * up) !== 0;
  if (!filled(seed, 0) || filled(seed, 1)) return region;
  const stack: Cell[] = [seed];
  region.set(...seed, true);
  while (stack.length > 0 && region.count < MAX_CONNECTED) {
    const c = stack.pop()!;
    for (const [i, side] of FACE_NORMALS.entries()) {
      if (faceAxis(i) === axis) continue;
      const next = [c[0] + side[0], c[1] + side[1], c[2] + side[2]] as const;
      let up = 0;
      if (filled(next, 0)) {
        // Up the wall, as long as there is room to climb on this side of it.
        while (up <= step && filled(next, up + 1) && !filled(c, up + 1)) up++;
        if (up > step || filled(next, up + 1)) continue;
      } else {
        while (up > -step && !filled(next, up)) up--;
        if (!filled(next, up)) continue;
      }
      const cell: Cell = [next[0] + n[0] * up, next[1] + n[1] * up, next[2] + n[2] * up];
      if (region.has(...cell)) continue;
      region.set(...cell, true);
      stack.push(cell);
    }
  }
  return region;
}

/**
 * The region of a click: the connected solid (6-connected), the connected face, flat or over
 * steps, or the connected voxels of the same or a similar colour.
 */
export function clickRegion(
  object: VoxelObject,
  x: number,
  y: number,
  z: number,
  face: number,
  { mode, step = 0, colors }: RegionOptions,
): SelectionMask {
  const region = new SelectionMask();
  const volume = object.volume;
  const seed = volume.get(x, y, z);
  if (seed === 0) return region;
  if (mode === 'face') return steppedFace(volume, [x, y, z], face, step);
  const stack: number[] = [x, y, z];
  region.set(x, y, z, true);
  while (stack.length > 0 && region.count < MAX_CONNECTED) {
    const cz = stack.pop()!;
    const cy = stack.pop()!;
    const cx = stack.pop()!;
    for (const [nx, ny, nz] of FACE_NORMALS) {
      const px = cx + nx;
      const py = cy + ny;
      const pz = cz + nz;
      if (region.has(px, py, pz)) continue;
      const v = volume.get(px, py, pz);
      if (v === 0 || (mode === 'color' && v !== seed && !colors?.has(v))) continue;
      region.set(px, py, pz, true);
      stack.push(px, py, pz);
    }
  }
  return region;
}
