import { describe, expect, it } from 'vitest';
import { applyOrientation, ORIENTATION_COUNT, quarterTurn, reflection } from './orientation';
import type { Transform } from './scene';
import {
  boxToWorld,
  cellToLocal,
  cellToWorld,
  composeTransform,
  invertTransform,
  isOnGrid,
  localToWorld,
  mixTransform,
  placeIn,
  settleTransform,
  turnOf,
  worldToLocal,
} from './transform';
import {
  anglesOfTurn,
  axisTurn,
  multiplyQuat,
  nearestOrientation,
  orientationOfTurn,
  orientationTurn,
  rotateByQuat,
  sameQuat,
  slerpQuat,
  turnOfAngles,
} from './turn';

const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i]!, 6);
  });

/** A repeatable spread of placements: every orientation, some with a turn, some without. */
function placements(): Transform[] {
  const out: Transform[] = [];
  for (let i = 0; i < ORIENTATION_COUNT; i += 5) {
    out.push({ x: i - 7, y: 3 - i, z: i * 2, orientation: i });
    out.push({
      x: i + 0.25,
      y: -i / 3,
      z: 2,
      orientation: i,
      turn: turnOfAngles(i * 7, 20 + i, -i * 3),
    });
  }
  return out;
}

describe('free turns', () => {
  it('turns counter-clockwise about an axis, as quarter turns do', () => {
    for (let axis = 0; axis < 3; axis++) {
      const q = axisTurn(axis, 90);
      expect(orientationOfTurn(q)).toBe(quarterTurn(axis));
      close(rotateByQuat(q, 1, 2, 3), applyOrientation(quarterTurn(axis), 1, 2, 3));
    }
    expect(orientationOfTurn(axisTurn(1, 45))).toBeNull();
    expect(nearestOrientation(axisTurn(1, 50))).toBe(quarterTurn(1));
    expect(nearestOrientation(axisTurn(1, 40))).toBe(0);
  });

  it('splits every orientation into a turn and a flip of X', () => {
    for (let o = 0; o < ORIENTATION_COUNT; o++) {
      const { turn, mirrored } = orientationTurn(o);
      close(rotateByQuat(turn, mirrored ? -1 : 1, 2, 3), applyOrientation(o, 1, 2, 3));
    }
  });

  it('gives angles that make the same turn', () => {
    for (const [x, y, z] of [
      [0, 30, 0],
      [10, -140, 35],
      [-80, 170, -60],
      [25, 40, 90],
    ] as const) {
      const q = turnOfAngles(x, y, z);
      expect(sameQuat(turnOfAngles(...anglesOfTurn(q)), q)).toBe(true);
    }
    expect(anglesOfTurn(axisTurn(1, 30))).toEqual([0, 30, 0]);
  });

  it('goes the short way between turns', () => {
    const half = slerpQuat(axisTurn(1, -170), axisTurn(1, 170), 0.5);
    expect(sameQuat(half, axisTurn(1, 180))).toBe(true);
  });
});

describe('placements with a free turn', () => {
  it('compose and invert like the points they move', () => {
    const list = placements();
    for (const a of list)
      for (const b of list) {
        const ab = composeTransform(a, b);
        close(localToWorld(ab, 1, 2, 3), localToWorld(a, ...localToWorld(b, 1, 2, 3)));
      }
    for (const a of list) {
      close(localToWorld(invertTransform(a), ...localToWorld(a, 4, -5, 6)), [4, -5, 6]);
      close(worldToLocal(a, ...localToWorld(a, 4, -5, 6)), [4, -5, 6]);
    }
  });

  it('come back to the grid when turns add up to a quarter', () => {
    const by = (d: number): Transform => ({
      x: 0,
      y: 0,
      z: 0,
      orientation: 0,
      turn: axisTurn(1, d),
    });
    const t = composeTransform(
      by(30),
      composeTransform(by(60), { x: 4, y: 5, z: 6, orientation: 0 }),
    );
    expect(isOnGrid(t)).toBe(true);
    expect(t).toEqual(
      composeTransform(
        { x: 0, y: 0, z: 0, orientation: quarterTurn(1) },
        { x: 4, y: 5, z: 6, orientation: 0 },
      ),
    );
    // Half a voxel off the grid it keeps a turn of nothing, unless it is told to snap.
    const off: Transform = { x: 0.5, y: 0, z: 0, orientation: 0, turn: axisTurn(1, 90) };
    expect(isOnGrid(settleTransform(off))).toBe(false);
    expect(settleTransform(off, true)).toEqual({ x: 1, y: 0, z: 0, orientation: quarterTurn(1) });
  });

  it('keep the grid of a turned parent', () => {
    const parent: Transform = { x: 3, y: 0, z: 1, orientation: 0, turn: axisTurn(1, 30) };
    const child: Transform = { x: 5, y: 2, z: 0, orientation: quarterTurn(0) };
    const world = composeTransform(parent, child);
    expect(isOnGrid(world)).toBe(false);
    expect(placeIn(parent, world)).toEqual(child);
    const moved = placeIn(parent, { ...world, x: world.x + 1 });
    expect(isOnGrid(moved)).toBe(true);
  });

  it('find the cell under the middle of a voxel', () => {
    const t: Transform = { x: 0, y: 0, z: 0, orientation: 0, turn: axisTurn(1, 90) };
    const exact: Transform = { x: 0, y: 0, z: 0, orientation: quarterTurn(1) };
    expect(cellToWorld(t, 2, 1, 5)).toEqual(cellToWorld(exact, 2, 1, 5));
    expect(cellToLocal(t, 2, 1, 5)).toEqual(cellToLocal(exact, 2, 1, 5));
    const box = { minX: 0, minY: 0, minZ: 0, maxX: 3, maxY: 1, maxZ: 7 };
    expect(boxToWorld(t, box)).toEqual(boxToWorld(exact, box));
  });

  it('mix the position straight and the turn at an even speed', () => {
    const a: Transform = { x: 0, y: 0, z: 0, orientation: 0 };
    const b: Transform = { x: 10, y: 0, z: 0, orientation: quarterTurn(2) };
    const m = mixTransform(a, b, 1 / 3);
    expect(m.x).toBeCloseTo(10 / 3);
    expect(sameQuat(turnOf(m).turn, axisTurn(2, 30))).toBe(true);
    // Ends are the keys themselves, on the grid.
    expect(mixTransform(a, b, 1)).toEqual(b);
    // A mirror image is not a turn away: only the position moves.
    expect(mixTransform(a, { ...b, orientation: reflection(0) }, 0.5)).toEqual({
      x: 5,
      y: 0,
      z: 0,
      orientation: 0,
    });
    expect(sameQuat(multiplyQuat(axisTurn(2, 30), axisTurn(2, 60)), axisTurn(2, 90))).toBe(true);
  });
});
