import { FACE_NORMALS, faceOf, type Vec3i } from './coords';
import { applyOrientation, composeOrientation, invertOrientation, orientCell } from './orientation';
import type { Transform } from './scene';
import {
  IDENTITY_QUAT,
  invertQuat,
  multiplyQuat,
  nearestOrientation,
  normalizeQuat,
  orientationOfTurn,
  orientationTurn,
  type Quat,
  rotateByQuat,
  slerpQuat,
  turnThrough,
} from './turn';
import type { Box } from './volume';

/**
 * Conversions between object-local and world space for a transform (orientation + integer
 * translation, and maybe a free turn). Points and directions are continuous; cells are voxel
 * coordinates: exact on the grid, the cell under the voxel's middle for a turned object.
 */

/** Placed on the voxel grid: cells land exactly on cells. */
export function isOnGrid(t: Transform): boolean {
  return t.turn === undefined;
}

export function localToWorld(
  t: Transform,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const p = dirToWorld(t, x, y, z);
  return [p[0] + t.x, p[1] + t.y, p[2] + t.z];
}

export function worldToLocal(
  t: Transform,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  return dirToLocal(t, x - t.x, y - t.y, z - t.z);
}

export function dirToWorld(
  t: Transform,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const p = applyOrientation(t.orientation, x, y, z);
  return t.turn ? rotateByQuat(t.turn, p[0], p[1], p[2]) : p;
}

export function dirToLocal(
  t: Transform,
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const p = t.turn ? rotateByQuat(invertQuat(t.turn), x, y, z) : [x, y, z];
  return applyOrientation(invertOrientation(t.orientation), p[0]!, p[1]!, p[2]!);
}

export function cellToWorld(t: Transform, x: number, y: number, z: number): Vec3i {
  if (t.turn) return cellAt(localToWorld(t, x + 0.5, y + 0.5, z + 0.5));
  const c = orientCell(t.orientation, x, y, z);
  return [c[0] + t.x, c[1] + t.y, c[2] + t.z];
}

export function cellToLocal(t: Transform, x: number, y: number, z: number): Vec3i {
  if (t.turn) return cellAt(worldToLocal(t, x + 0.5, y + 0.5, z + 0.5));
  return orientCell(invertOrientation(t.orientation), x - t.x, y - t.y, z - t.z);
}

/** The cell a point is in; one a hair below an edge counts as on it. */
function cellAt(p: readonly number[]): Vec3i {
  return [
    Math.floor(p[0]! + 1e-7) || 0,
    Math.floor(p[1]! + 1e-7) || 0,
    Math.floor(p[2]! + 1e-7) || 0,
  ];
}

/** The face an axis points out of: the one it points along most. */
function faceAlong(d: readonly number[]): number {
  let axis = 0;
  for (let a = 1; a < 3; a++) if (Math.abs(d[a]!) > Math.abs(d[axis]!) + 1e-9) axis = a;
  return faceOf(axis, d[axis]!);
}

/** The world face index of a local face. */
export function faceToWorld(t: Transform, face: number): number {
  const n = FACE_NORMALS[face]!;
  return faceAlong(dirToWorld(t, n[0], n[1], n[2]));
}

/** The local face index of a world face. */
export function faceToLocal(t: Transform, face: number): number {
  const n = FACE_NORMALS[face]!;
  return faceAlong(dirToLocal(t, n[0], n[1], n[2]));
}

export function isIdentityTransform(t: Transform): boolean {
  return t.x === 0 && t.y === 0 && t.z === 0 && t.orientation === 0 && !t.turn;
}

export function sameTransform(a: Transform, b: Transform): boolean {
  if (a.x !== b.x || a.y !== b.y || a.z !== b.z || a.orientation !== b.orientation) return false;
  if (!a.turn || !b.turn) return !a.turn && !b.turn;
  return a.turn.every((v, i) => v === b.turn![i]);
}

/**
 * Puts a placement in its plainest form: a turn made of quarter turns becomes part of the
 * orientation. Then, when it also sits on whole voxels, it is back on the grid. With `snap` it is
 * put on whole voxels whenever its turn allows: the rule for placements in a parent.
 */
export function settleTransform(t: Transform, snap = false): Transform {
  if (!t.turn) return snap ? roundTransform(t) : t;
  const right = orientationOfTurn(t.turn);
  if (right === null) return { ...t, turn: normalizeQuat(t.turn) };
  const orientation = composeOrientation(right, t.orientation);
  const whole = [t.x, t.y, t.z].every((v) => Math.abs(v - Math.round(v)) < 1e-6);
  if (whole || snap) return roundTransform({ x: t.x, y: t.y, z: t.z, orientation });
  return { x: t.x, y: t.y, z: t.z, orientation, turn: IDENTITY_QUAT };
}

function roundTransform(t: Transform): Transform {
  if (Number.isInteger(t.x) && Number.isInteger(t.y) && Number.isInteger(t.z)) return t;
  return {
    x: Math.round(t.x) || 0,
    y: Math.round(t.y) || 0,
    z: Math.round(t.z) || 0,
    orientation: t.orientation,
  };
}

/** `outer ∘ inner`: a point goes through `inner` first (a child inside its parent). */
export function composeTransform(outer: Transform, inner: Transform): Transform {
  if (isIdentityTransform(outer)) return inner;
  const [x, y, z] = dirToWorld(outer, inner.x, inner.y, inner.z);
  const out = {
    x: x + outer.x,
    y: y + outer.y,
    z: z + outer.z,
    orientation: composeOrientation(outer.orientation, inner.orientation),
  };
  if (!outer.turn && !inner.turn) return out;
  const seen = turnThrough(outer.orientation, inner.turn ?? IDENTITY_QUAT);
  return settleTransform({
    ...out,
    turn: outer.turn ? multiplyQuat(outer.turn, seen) : seen,
  });
}

export function invertTransform(t: Transform): Transform {
  const orientation = invertOrientation(t.orientation);
  const [x, y, z] = dirToLocal(t, -t.x, -t.y, -t.z);
  if (!t.turn) return { x, y, z, orientation };
  return { x, y, z, orientation, turn: turnThrough(orientation, invertQuat(t.turn)) };
}

/** The placement in `parent` (a world transform) of something placed at `world`, on its grid. */
export function placeIn(parent: Transform, world: Transform): Transform {
  return settleTransform(composeTransform(invertTransform(parent), world), true);
}

/** Everything the rotation part does as one turn, after a flip of X when it mirrors. */
export function turnOf(t: Transform): { turn: Quat; mirrored: boolean } {
  const { turn, mirrored } = orientationTurn(t.orientation);
  return { turn: t.turn ? normalizeQuat(multiplyQuat(t.turn, turn)) : turn, mirrored };
}

/** The same place with its rotation part set to a turn (mirroring kept). */
export function withTurn(t: Transform, turn: Quat): Transform {
  const own = orientationTurn(t.orientation).turn;
  return settleTransform({ ...t, turn: multiplyQuat(turn, invertQuat(own)) }, false);
}

/**
 * Between two placements: the pivot (a local point) goes straight, the turn the short way round
 * it. A mirrored placement cannot turn into a plain one, so those only move.
 */
export function mixTransform(
  a: Transform,
  b: Transform,
  k: number,
  pivot: readonly [number, number, number] = [0, 0, 0],
): Transform {
  const from = turnOf(a);
  const to = turnOf(b);
  if (from.mirrored !== to.mirrored || (a.orientation === b.orientation && !a.turn && !b.turn))
    return {
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      z: a.z + (b.z - a.z) * k,
      orientation: a.orientation,
      ...(a.turn ? { turn: a.turn } : {}),
    };
  const p = localToWorld(a, ...pivot);
  const q = localToWorld(b, ...pivot);
  const turn = multiplyQuat(
    slerpQuat(from.turn, to.turn, k),
    invertQuat(orientationTurn(a.orientation).turn),
  );
  const at = { x: 0, y: 0, z: 0, orientation: a.orientation, turn };
  const o = dirToWorld(at, ...pivot);
  return settleTransform({
    ...at,
    x: p[0] + (q[0] - p[0]) * k - o[0],
    y: p[1] + (q[1] - p[1]) * k - o[1],
    z: p[2] + (q[2] - p[2]) * k - o[2],
  });
}

/** The placement turned about a point of the space it is in. */
export function turnAbout(t: Transform, q: Quat, about: readonly number[]): Transform {
  const by = rotateByQuat(q, about[0]!, about[1]!, about[2]!);
  return composeTransform(
    {
      x: about[0]! - by[0],
      y: about[1]! - by[1],
      z: about[2]! - by[2],
      orientation: 0,
      turn: q,
    },
    t,
  );
}

/**
 * The closest placement on the grid: the nearest quarter turns, moved so a local point stays
 * within half a voxel of where it was. What MagicaVoxel can hold of a free turn.
 */
export function nearestOnGrid(
  t: Transform,
  pivot: readonly [number, number, number] = [0, 0, 0],
): Transform {
  if (!t.turn) return t;
  const orientation = composeOrientation(nearestOrientation(t.turn), t.orientation);
  const at = localToWorld(t, ...pivot);
  const o = applyOrientation(orientation, ...pivot);
  return {
    x: Math.round(at[0] - o[0]) || 0,
    y: Math.round(at[1] - o[1]) || 0,
    z: Math.round(at[2] - o[2]) || 0,
    orientation,
  };
}

/** The world cells a local cell box reaches into; exact on the grid. */
export function boxToWorld(t: Transform, b: Box): Box {
  if (!t.turn) {
    const p = cellToWorld(t, b.minX, b.minY, b.minZ);
    const q = cellToWorld(t, b.maxX, b.maxY, b.maxZ);
    return {
      minX: Math.min(p[0], q[0]),
      minY: Math.min(p[1], q[1]),
      minZ: Math.min(p[2], q[2]),
      maxX: Math.max(p[0], q[0]),
      maxY: Math.max(p[1], q[1]),
      maxZ: Math.max(p[2], q[2]),
    };
  }
  const { min, max } = boxCorners(t, b);
  const lo = min.map((v) => Math.floor(v + 1e-6));
  const hi = max.map((v) => Math.ceil(v - 1e-6) - 1);
  return { minX: lo[0]!, minY: lo[1]!, minZ: lo[2]!, maxX: hi[0]!, maxY: hi[1]!, maxZ: hi[2]! };
}

/** The world box, in points, around a local cell box. */
export function boxCorners(
  t: Transform,
  b: Box,
): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.minX, b.maxX + 1])
    for (const y of [b.minY, b.maxY + 1])
      for (const z of [b.minZ, b.maxZ + 1]) {
        const p = localToWorld(t, x, y, z);
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a]!, p[a]!);
          max[a] = Math.max(max[a]!, p[a]!);
        }
      }
  return { min, max };
}
