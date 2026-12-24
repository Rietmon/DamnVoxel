import {
  applyOrientation,
  ORIENTATION_COUNT,
  orientationDeterminant,
  orientationMatrix,
} from './orientation';

/**
 * Free turns: unit quaternions (x, y, z, w). A node is placed by whole voxels and one of the 48
 * orientations; a free turn comes on top of that (see `Transform.turn`) and leaves the voxels as
 * they are: only the way they are seen, picked and exported turns.
 */
export type Quat = readonly [number, number, number, number];

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

/** Two turns closer than this (per component) are the same. */
const EPSILON = 1e-6;

/** a · b: `b` turns first. */
export function multiplyQuat(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function invertQuat(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** Unit length, and w ≥ 0 so equal turns look equal. */
export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(len > 0)) return IDENTITY_QUAT;
  const s = (q[3] < 0 ? -1 : 1) / len;
  return [q[0] * s || 0, q[1] * s || 0, q[2] * s || 0, q[3] * s];
}

/** A point or direction turned by a unit quaternion. */
export function rotateByQuat(q: Quat, x: number, y: number, z: number): [number, number, number] {
  const [a, b, c, w] = q;
  // v + 2w(q × v) + 2 q × (q × v)
  const tx = 2 * (b * z - c * y);
  const ty = 2 * (c * x - a * z);
  const tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx];
}

/** A turn about axis 0 X, 1 Y, 2 Z, counter-clockwise seen from its + end. */
export function axisTurn(axis: number, degrees: number): Quat {
  const h = (degrees * Math.PI) / 360;
  const s = Math.sin(h);
  return normalizeQuat([axis === 0 ? s : 0, axis === 1 ? s : 0, axis === 2 ? s : 0, Math.cos(h)]);
}

/** The quaternion of a row-major rotation matrix (determinant +1). */
export function quatOfMatrix(m: readonly number[]): Quat {
  const [a, b, c, d, e, f, g, h, i] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const trace = a + e + i;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    return normalizeQuat([(h - f) / s, (c - g) / s, (d - b) / s, s / 4]);
  }
  if (a > e && a > i) {
    const s = 2 * Math.sqrt(1 + a - e - i);
    return normalizeQuat([s / 4, (b + d) / s, (c + g) / s, (h - f) / s]);
  }
  if (e > i) {
    const s = 2 * Math.sqrt(1 + e - a - i);
    return normalizeQuat([(b + d) / s, s / 4, (f + h) / s, (c - g) / s]);
  }
  const s = 2 * Math.sqrt(1 + i - a - e);
  return normalizeQuat([(c + g) / s, (f + h) / s, s / 4, (d - b) / s]);
}

/**
 * An orientation as a turn, after a flip of X when it is a reflection: O = turn · flip. That is
 * how a file with separate rotation and scale (glTF) holds it.
 */
export function orientationTurn(orientation: number): { turn: Quat; mirrored: boolean } {
  const known = TURNS.get(orientation);
  if (known) return known;
  const mirrored = orientationDeterminant(orientation) < 0;
  const m = orientationMatrix(orientation);
  if (mirrored) for (const k of [0, 3, 6]) m[k] = -m[k]! || 0;
  const out = { turn: quatOfMatrix(m), mirrored };
  TURNS.set(orientation, out);
  return out;
}
const TURNS = new Map<number, { turn: Quat; mirrored: boolean }>();

/** O · q · O⁻¹: the turn `q` seen through an orientation. */
export function turnThrough(orientation: number, q: Quat): Quat {
  const v = applyOrientation(orientation, q[0], q[1], q[2]);
  const d = orientationDeterminant(orientation);
  return [v[0] * d || 0, v[1] * d || 0, v[2] * d || 0, q[3]];
}

export function sameQuat(a: Quat, b: Quat, epsilon = EPSILON): boolean {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return a.every((v, i) => Math.abs(v - s * b[i]!) < epsilon);
}

const RIGHT_TURNS: { orientation: number; turn: Quat }[] = [];

/** The orientation a turn is, when it is made of quarter turns; null for any other. */
export function orientationOfTurn(q: Quat, epsilon = EPSILON): number | null {
  for (const r of rightTurns()) if (sameQuat(r.turn, q, epsilon)) return r.orientation;
  return null;
}

/** The orientation closest to a turn (a rotation, never a reflection). */
export function nearestOrientation(q: Quat): number {
  let best = 0;
  let score = -1;
  for (const r of rightTurns()) {
    const d = Math.abs(r.turn[0] * q[0] + r.turn[1] * q[1] + r.turn[2] * q[2] + r.turn[3] * q[3]);
    // A clear win only: equally near ones keep the first, the plainest.
    if (d > score + 1e-9) {
      score = d;
      best = r.orientation;
    }
  }
  return best;
}

function rightTurns(): readonly { orientation: number; turn: Quat }[] {
  if (RIGHT_TURNS.length === 0)
    for (let i = 0; i < ORIENTATION_COUNT; i++) {
      const { turn, mirrored } = orientationTurn(i);
      if (!mirrored) RIGHT_TURNS.push({ orientation: i, turn });
    }
  return RIGHT_TURNS;
}

/** Between two turns the short way round, at an even speed. */
export function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d = Math.min(1, d * s);
  const angle = Math.acos(d);
  const sin = Math.sin(angle);
  // Nearly the same turn: a straight mix is exact enough and never divides by zero.
  const ka = sin < 1e-5 ? 1 - t : Math.sin((1 - t) * angle) / sin;
  const kb = (sin < 1e-5 ? t : Math.sin(t * angle) / sin) * s;
  return normalizeQuat([
    a[0] * ka + b[0] * kb,
    a[1] * ka + b[1] * kb,
    a[2] * ka + b[2] * kb,
    a[3] * ka + b[3] * kb,
  ]);
}

const DEG = 180 / Math.PI;

/**
 * A turn as three angles in degrees for number fields: about X first, then Z, then Y, so the
 * usual turn about the upright axis is one number whatever the tilt.
 */
export function anglesOfTurn(q: Quat): [number, number, number] {
  // Columns of the matrix are the turned axes; R = Ry · Rz · Rx.
  const x = rotateByQuat(q, 1, 0, 0);
  const y = rotateByQuat(q, 0, 1, 0);
  const z = rotateByQuat(q, 0, 0, 1);
  const az = Math.asin(Math.max(-1, Math.min(1, x[1])));
  const clean = (v: number) => Math.round(v * DEG * 1e4) / 1e4 || 0;
  if (Math.abs(x[1]) > 1 - 1e-9)
    // Pointing straight up or down: X and Y turn about the same line, all goes to Y.
    return [0, clean(Math.atan2(z[0], z[2])), clean(az)];
  return [clean(Math.atan2(-z[1], y[1])), clean(Math.atan2(-x[2], x[0])), clean(az)];
}

/** The turn of three angles in degrees; the inverse of {@link anglesOfTurn}. */
export function turnOfAngles(x: number, y: number, z: number): Quat {
  return normalizeQuat(multiplyQuat(axisTurn(1, y), multiplyQuat(axisTurn(2, z), axisTurn(0, x))));
}
