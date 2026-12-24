import { describe, expect, it } from 'vitest';
import { alignNodes, dropToGround, pivotPlace, placeNode, placePivot } from './arrange';
import { VoxelDocument } from './document';
import { quarterTurn } from './orientation';
import { SetPivotCommand, worldPivot } from './pivot';
import { InsertNodeCommand, turnCentre, turnNodes, worldBounds } from './scene-edit';
import { localToWorld } from './transform';
import { axisTurn } from './turn';

function setup() {
  const doc = VoxelDocument.createEmpty();
  const a = doc.scene.objects()[0]!;
  for (let x = 0; x < 4; x++) for (let y = 0; y < 2; y++) a.volume.set(x, y, 0, 2);
  const b = doc.scene.createObject('B');
  b.volume.set(0, 0, 0, 3);
  b.transform = { x: 10, y: 5, z: 3, orientation: 0 };
  doc.history.execute(new InsertNodeCommand('B', b, doc.scene.root, 1));
  return { doc, a, b };
}

describe('arranging', () => {
  it('aligns sides and middles to the target', () => {
    const { doc, a, b } = setup();
    alignNodes(doc, a, [a, b], 0, 'min');
    expect(worldBounds([b])!.minX).toBe(0);
    alignNodes(doc, a, [b], 0, 'max');
    expect(worldBounds([b])!.maxX).toBe(3);
    alignNodes(doc, a, [b], 1, 'center');
    expect(worldBounds([b])!.minY).toBe(1);
    doc.history.undo();
    expect(worldBounds([b])!.minY).toBe(5);
  });

  it('puts things on the ground and places them by numbers', () => {
    const { doc, b } = setup();
    expect(dropToGround(doc, [b])).toBe(true);
    expect(worldBounds([b])!.minY).toBe(0);
    expect(dropToGround(doc, [b])).toBe(false);
    placeNode(doc, b, 2, -7);
    expect(worldBounds([b])!.minZ).toBe(-7);
  });

  it('puts the pivot at the bottom, the middle or the selected voxels, and moves nothing', () => {
    const { doc, a } = setup();
    a.transform = { x: 3, y: 0, z: 0, orientation: quarterTurn(1) };
    expect(pivotPlace(a, 'bottom')).toEqual([2, 0, 0.5]);
    expect(pivotPlace(a, 'center')).toEqual([2, 1, 0.5]);
    expect(pivotPlace(a, 'selection')).toBeNull();
    a.selection.set(3, 1, 0, true);
    expect(pivotPlace(a, 'selection')).toEqual([3.5, 1.5, 0.5]);
    const before = worldBounds([a]);
    doc.history.execute(new SetPivotCommand(a, [3.5, 1.5, 0.5]));
    expect(worldBounds([a])).toEqual(before);
    expect(worldPivot(a)).toEqual(localToWorld(a.transform, 3.5, 1.5, 0.5));
    placePivot(doc, a, 1, 7);
    expect(worldPivot(a)[1]).toBe(7);
    doc.history.undo();
    doc.history.undo();
    expect(a.pivot).toBeUndefined();
  });

  it('turns a node about its own pivot, and several about their middle', () => {
    const { doc, a, b } = setup();
    a.pivot = [0, 0, 0.5];
    const hinge = worldPivot(a);
    turnNodes(doc, [a], axisTurn(1, 30), turnCentre([a])!, 'Turn');
    worldPivot(a).forEach((v, i) => {
      expect(v).toBeCloseTo(hinge[i]!, 9);
    });
    expect(a.transform.turn).toBeDefined();
    // Two more steps of 30° make a quarter: back on the grid, about the same hinge.
    turnNodes(doc, [a], axisTurn(1, 60), turnCentre([a])!, 'Turn');
    expect(a.transform.turn).toBeUndefined();
    expect(a.transform.orientation).toBe(quarterTurn(1));
    doc.history.undo();
    doc.history.undo();
    expect(a.transform).toEqual({ x: 0, y: 0, z: 0, orientation: 0 });
    const box = worldBounds([a, b])!;
    expect(turnCentre([a, b])).toEqual([(box.minX + box.maxX + 1) / 2, 3, 2]);
  });
});
