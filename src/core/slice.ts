import type { Modifier } from './modifiers';
import { orientationRows } from './orientation';
import type { Transform } from './scene';
import { dirToLocal } from './transform';
import type { Box } from './volume';

/**
 * A cut through the world along one axis: cells past `at` are hidden — above it with dir 1,
 * below it with dir −1. Cell `at` itself stays.
 */
export interface WorldSlice {
  readonly axis: 0 | 1 | 2;
  readonly at: number;
  readonly dir: 1 | -1;
}

/**
 * The cut seen from one object. An axis-aligned orientation maps a world axis onto one local
 * axis, so in the object's own space the cut is `sign · cell[axis] > limit` — a half-space the
 * mesher, the picker and the tools can all apply cheaply and exactly. An object with a free turn
 * meets the cut at a slant: `plane` is then the direction of hiding, and a cell is hidden when its
 * middle is past `limit` along it.
 */
export interface LocalClip {
  readonly axis: number;
  readonly sign: 1 | -1;
  readonly limit: number;
  readonly plane?: readonly [number, number, number];
}

/** The local form of a world cut for an object placed at `t`. */
export function sliceClip(t: Transform, slice: WorldSlice): LocalClip {
  const { perm, signs } = orientationRows(t.orientation);
  const a = slice.axis;
  const s = signs[a] as 1 | -1;
  const origin = a === 0 ? t.x : a === 1 ? t.y : t.z;
  if (t.turn) {
    const n = dirToLocal(
      t,
      a === 0 ? slice.dir : 0,
      a === 1 ? slice.dir : 0,
      a === 2 ? slice.dir : 0,
    );
    const edge = slice.dir > 0 ? slice.at + 1 : -slice.at;
    return { axis: perm[a]!, sign: 1, limit: edge - slice.dir * origin + 1e-6, plane: n };
  }
  // World cell of a local cell along a: s · c[perm[a]] − (s < 0 ? 1 : 0) + origin (see
  // orientCell). Hidden when dir · world > dir · at.
  const off = s < 0 ? 1 : 0;
  return {
    axis: perm[a]!,
    sign: (slice.dir * s) as 1 | -1,
    limit: slice.dir * (slice.at - origin + off),
  };
}

/** A key that changes whenever the cut does. */
export function sliceKey(slice: WorldSlice | null): string {
  return slice ? `${slice.axis},${slice.at},${slice.dir}` : '';
}

/** The same for the cut as one object sees it. */
export function clipKey(clip: LocalClip | null): string {
  return clip ? `${clip.plane ?? clip.axis},${clip.sign},${clip.limit}` : '';
}

export function isClipped(clip: LocalClip, x: number, y: number, z: number): boolean {
  const n = clip.plane;
  if (n) return n[0] * (x + 0.5) + n[1] * (y + 0.5) + n[2] * (z + 0.5) > clip.limit;
  const c = clip.axis === 0 ? x : clip.axis === 1 ? y : z;
  return clip.sign * c > clip.limit;
}

/**
 * The part of a local box the cut leaves visible, or null when it hides all of it. A slanted cut
 * leaves the box as it is: there each cell has to be asked.
 */
export function clipBox(box: Box, clip: LocalClip): Box | null {
  if (clip.plane) return box;
  const lo: [number, number, number] = [box.minX, box.minY, box.minZ];
  const hi: [number, number, number] = [box.maxX, box.maxY, box.maxZ];
  if (clip.sign > 0) hi[clip.axis] = Math.min(hi[clip.axis]!, clip.limit);
  else lo[clip.axis] = Math.max(lo[clip.axis]!, -clip.limit);
  if (lo[clip.axis]! > hi[clip.axis]!) return null;
  return { minX: lo[0], minY: lo[1], minZ: lo[2], maxX: hi[0], maxY: hi[1], maxZ: hi[2] };
}

/** Drops the cells of an operation that the cut hides: tools never touch what you cannot see. */
export function sliceModifier(clip: LocalClip | null): Modifier {
  return (op) =>
    clip
      ? {
          action: op.action,
          forEachCell(visit) {
            op.forEachCell((x, y, z, color) => {
              if (!isClipped(clip, x, y, z)) visit(x, y, z, color);
            });
          },
        }
      : op;
}
