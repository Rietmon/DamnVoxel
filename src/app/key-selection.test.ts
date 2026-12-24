import { describe, expect, it } from 'vitest';
import { KeyCommand, showFrame } from '../core/animation';
import { VoxelDocument } from '../core/document';
import type { VoxelObject } from '../core/scene';
import { KeySelection, keysOf } from './key-selection';

function setup() {
  const doc = VoxelDocument.createEmpty();
  const a = doc.scene.objects()[0]!;
  a.volume.set(0, 0, 0, 1);
  const b = doc.scene.createObject('B');
  doc.scene.attach(b, doc.scene.root);
  b.volume.set(0, 0, 0, 2);
  const key = (o: VoxelObject, frame: number, x: number) => {
    showFrame(doc, frame);
    o.transform = { x, y: 0, z: 0, orientation: 0 };
    doc.history.execute(new KeyCommand(o, frame, 'place', true, 0));
  };
  for (const f of [0, 4, 8]) key(a, f, f);
  for (const f of [0, 6]) key(b, f, f * 10);
  return { doc, a, b, keys: new KeySelection(() => doc) };
}

const places = (o: VoxelObject) =>
  [...o.keys!.transforms].sort((p, q) => p[0] - q[0]).map(([f, t]) => [f, t.x]);

describe('KeySelection', () => {
  it('moves keys of several objects as one step and keeps them picked', () => {
    const { doc, a, b, keys } = setup();
    keys.set([...keysOf(a, 4), ...keysOf(b, 6)]);
    expect(keys.shift(2)).toBe(true);
    expect(places(a)).toEqual([
      [0, 0],
      [6, 4],
      [10, 8],
    ]);
    expect(places(b)).toEqual([
      [0, 0],
      [8, 60],
    ]);
    expect(keys.keys.map((r) => r.frame)).toEqual([6, 10, 8]);
    doc.history.undo();
    expect(places(a).map(([f]) => f)).toEqual([0, 4, 8]);
    // The picked keys are gone with the undo.
    expect(keys.keys).toEqual([]);
  });

  it('never goes before frame 0 and replaces what it lands on', () => {
    const { a, keys } = setup();
    keys.set(keysOf(a, 4, 4));
    keys.shift(-10);
    expect(places(a)).toEqual([
      [0, 4],
      [8, 8],
    ]);
    expect(keys.shift(-1)).toBe(false);
  });

  it('duplicates at a frame, or right behind itself', () => {
    const { a, keys } = setup();
    keys.set(keysOf(a));
    keys.duplicateAt(12);
    expect(places(a).map(([f]) => f)).toEqual([0, 4, 8, 12, 16, 20]);
    keys.set(keysOf(a, 0, 4));
    keys.duplicateAt(0);
    expect(places(a).map(([f, x]) => `${f}:${x}`)).toContain('5:0');
  });

  it('copies of model frames are voxels of their own', () => {
    const { doc, a, keys } = setup();
    showFrame(doc, 0);
    doc.history.execute(new KeyCommand(a, 0, 'model', true, 0));
    keys.set(keysOf(a, 0, 0).filter((r) => r.kind === 'model'));
    keys.duplicateAt(3);
    const { volumes } = a.keys!;
    volumes.get(3)!.set(5, 5, 5, 1);
    expect(volumes.get(0)!.get(5, 5, 5)).toBe(0);
  });

  it('toggles and deletes', () => {
    const { doc, a, b, keys } = setup();
    keys.selectAll();
    expect(keys.keys).toHaveLength(5);
    keys.toggle(keysOf(a));
    expect(keys.keys.every((r) => r.node === b)).toBe(true);
    keys.toggle(keysOf(a, 8));
    expect(keys.remove()).toBe(true);
    expect(places(a).map(([f]) => f)).toEqual([0, 4]);
    expect(b.keys!.transforms.size).toBe(0);
    doc.history.undo();
    expect(places(b)).toHaveLength(2);
  });
});
