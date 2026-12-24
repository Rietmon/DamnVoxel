import { describe, expect, it } from 'vitest';
import { VoxelDocument } from '../core/document';
import { worldTransform } from '../core/scene';
import { linkedCopiesOf, turnNodes } from '../core/scene-edit';
import { localToWorld } from '../core/transform';
import { axisTurn } from '../core/turn';
import { DEFAULT_RENDER } from '../render/pathtracer';
import { lightKey, materialRows, sceneGrid } from './render-scene';

describe('render scene', () => {
  it('starts a picture over only for settings that change the light', () => {
    const base = lightKey(DEFAULT_RENDER);
    for (const look of [
      { exposure: 2 },
      { bloom: 0.5 },
      { tonemap: 'none' as const },
      { denoise: true },
      { samples: 64 },
    ])
      expect(lightKey({ ...DEFAULT_RENDER, ...look })).toBe(base);
    for (const light of [
      { sunYaw: 10 },
      { fog: 0.01 },
      { aperture: 1 },
      { ground: false },
      { transparent: true },
    ])
      expect(lightKey({ ...DEFAULT_RENDER, ...light })).not.toBe(base);
  });

  it('has nothing to trace in an empty document', () => {
    expect(sceneGrid(VoxelDocument.createEmpty())).toBe('empty');
  });

  it('keeps a freely turned object in cells of its own, once for all its copies', () => {
    const doc = VoxelDocument.createEmpty();
    const a = doc.scene.objects()[0]!;
    for (let x = 0; x < 6; x++) a.volume.set(x, 0, 0, 2);
    const [b, c] = [0, 1].flatMap(() => linkedCopiesOf(doc, [a]));
    turnNodes(doc, [b!], axisTurn(1, 30), [0, 0, 0], 'Turn');
    turnNodes(doc, [c!], axisTurn(2, -50), [3, 0, 0], 'Turn');
    const grid = sceneGrid(doc);
    if (typeof grid === 'string') throw new Error(grid);
    expect(grid.parts).toHaveLength(3);
    expect(grid.parts[2]!.offset).toEqual(grid.parts[1]!.offset);
    expect(grid.cells.filter((v) => v !== 0)).toHaveLength(12);
    // The way in takes the middle of every voxel to the middle of its cell.
    const order = doc.scene.objects().filter((o) => o !== a);
    const { toCells: m, offset, size } = grid.parts[1 + order.indexOf(c!)]!;
    for (let x = 0; x < 6; x++) {
      const w = localToWorld(worldTransform(c!), x + 0.5, 0.5, 0.5);
      const cell = [0, 1, 2].map(
        (r) => m[r * 4]! * w[0] + m[r * 4 + 1]! * w[1] + m[r * 4 + 2]! * w[2] + m[r * 4 + 3]!,
      );
      cell.forEach((v, i) => {
        expect(v).toBeCloseTo([x + 0.5, 0.5, 0.5][i]!, 6);
      });
    }
    expect(size).toEqual([6, 1, 1]);
    expect(grid.cells[offset[0] + 5 + grid.size[0] * offset[1]]).toBe(2);
  });

  it('gives clouds and mediums their density', () => {
    const doc = VoxelDocument.createEmpty();
    doc.palette.setEntry(5, {
      ...doc.palette.entry(5),
      material: new Map([
        ['_type', '_cloud'],
        ['_d', '0.2'],
      ]),
    });
    expect(materialRows(doc)[5]).toMatchObject({ volume: 'cloud', density: 0.2 });
    expect(materialRows(doc)[6]).toMatchObject({ volume: null, density: 0 });
  });
});
