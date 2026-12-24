import type { SceneNode, Transform } from '../core/scene';
import { dirToWorld, localToWorld, nearestOnGrid, settleTransform } from '../core/transform';
import { invertQuat, multiplyQuat, orientationTurn, type Quat } from '../core/turn';
import { transformToVox, type Vec3i, vectorFromVox } from './vox-axes';

/**
 * Free turns and pivots in .vox (docs/formats.md, “Free turns”). MagicaVoxel places things by
 * whole voxels and quarter turns only, so the file gets the nearest such place, and a key in the
 * transform node's dictionary says how far the real one is from it. Everything is measured from
 * the middle of the model, which is what a placement in the file means, so an object moved in
 * MagicaVoxel keeps its turn; one that was turned there takes the new turn alone.
 */

export const PLACE_KEY = '_vx_place';

/** What is left between a placement in the file and the real one. */
export interface Rest {
  /** The rotation (`_r` orientation, file axes) it was written with. */
  rotation: number;
  /** From where the file puts the middle of the model to where it is, editor axes. */
  move: readonly [number, number, number];
  turn: Quat;
}

export interface PlaceNote {
  /** The pivot, from the middle of the model. */
  pivot: readonly [number, number, number] | null;
  frames: ReadonlyMap<number, Rest>;
}

const round = (v: number, digits: number) => Number(v.toFixed(digits)) || 0;

/** A placement as the file can hold it, and what is left of it; `shape` as in transformToVox. */
export function splitPlace(
  t: Transform,
  shape?: { origin: Vec3i; pivot: Vec3i },
): { rotation: number; t: Vec3i; rest: Rest | null } {
  if (!t.turn) return { ...transformToVox(t, shape), rest: null };
  const middle = middleOf(shape);
  const near = nearestOnGrid(t, middle);
  const written = transformToVox(near, shape);
  const real = localToWorld(t, ...middle);
  const kept = localToWorld(near, ...middle);
  // turn · O = rest · Oₙ, both mirrored alike.
  const whole = multiplyQuat(t.turn, orientationTurn(t.orientation).turn);
  const turn = multiplyQuat(whole, invertQuat(orientationTurn(near.orientation).turn));
  return {
    ...written,
    rest: {
      rotation: written.rotation,
      move: [real[0] - kept[0], real[1] - kept[1], real[2] - kept[2]],
      turn,
    },
  };
}

/** The middle of a model in the object's own space, editor axes. */
export function middleOf(shape?: { origin: Vec3i; pivot: Vec3i }): Vec3i {
  if (!shape) return [0, 0, 0];
  const { origin: o, pivot: p } = shape;
  return vectorFromVox([o[0] + p[0], o[1] + p[1], o[2] + p[2]]);
}

/** The real placement from the one in the file (`middle` as in {@link middleOf}). */
export function joinPlace(
  t: Transform,
  rotation: number,
  rest: Rest | undefined,
  middle: Vec3i,
): Transform {
  if (!rest || rest.rotation !== rotation) return t;
  const at = localToWorld(t, ...middle);
  const turned = { ...t, turn: rest.turn };
  const o = dirToWorld(turned, ...middle);
  return settleTransform({
    ...turned,
    x: at[0] + rest.move[0] - o[0],
    y: at[1] + rest.move[1] - o[1],
    z: at[2] + rest.move[2] - o[2],
  });
}

/** The note for a node's dictionary; null when the file says it all already. */
export function writePlaceNote(
  node: SceneNode,
  middle: Vec3i,
  frames: ReadonlyMap<number, Rest | null>,
): string | null {
  const rests = [...frames].filter((e): e is [number, Rest] => e[1] !== null);
  if (rests.length === 0 && !node.pivot) return null;
  return JSON.stringify({
    v: 1,
    ...(node.pivot ? { pivot: node.pivot.map((v, a) => round(v - middle[a]!, 4)) } : {}),
    ...(rests.length > 0
      ? {
          frames: rests.map(([f, r]) => [
            f,
            r.rotation,
            ...r.move.map((v) => round(v, 6)),
            ...r.turn.map((v) => round(v, 8)),
          ]),
        }
      : {}),
  });
}

/** A note read back; anything unreadable is left out. */
export function readPlaceNote(text: string | undefined): PlaceNote {
  const frames = new Map<number, Rest>();
  if (!text) return { pivot: null, frames };
  const numbers = (v: unknown, n: number): v is number[] =>
    Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x));
  try {
    const o = JSON.parse(text) as { pivot?: unknown; frames?: unknown };
    if (Array.isArray(o.frames))
      for (const f of o.frames)
        if (numbers(f, 9) && Math.hypot(...f.slice(5)) > 0.5)
          frames.set(f[0]!, {
            rotation: f[1]!,
            move: [f[2]!, f[3]!, f[4]!],
            turn: [f[5]!, f[6]!, f[7]!, f[8]!],
          });
    return { pivot: numbers(o.pivot, 3) ? [o.pivot[0]!, o.pivot[1]!, o.pivot[2]!] : null, frames };
  } catch {
    return { pivot: null, frames };
  }
}
