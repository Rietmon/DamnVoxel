import { describe, expect, it } from 'vitest';
import { packRgba } from '../core/color';
import { TestContext } from '../core/tools/test-context';
import {
  cellToSheet,
  drawLayer,
  SheetStroke,
  SLICE_VIEWS,
  type SliceAxis,
  sheetToCell,
} from './slice-views';
import type { ToolController } from './tool-controller';

describe('slice views', () => {
  it('map cells to the sheet and back', () => {
    for (const { axis } of SLICE_VIEWS) {
      const cell: [number, number, number] = [3, -4, 7];
      const [u, v] = cellToSheet(axis, cell);
      expect(sheetToCell(axis, u, v, cell[axis])).toEqual(cell);
    }
    // Front: higher is up the sheet, +x to the right. Right: +z to the left.
    expect(cellToSheet(2, [1, 5, 0])[1]).toBeLessThan(cellToSheet(2, [1, 4, 0])[1]);
    expect(cellToSheet(0, [0, 0, 5])[0]).toBeLessThan(cellToSheet(0, [0, 0, 4])[0]);
  });

  it('draw the layer and hint at the one behind', () => {
    const ctx = new TestContext();
    ctx.object.volume.set(0, 0, 0, 1);
    ctx.object.volume.set(1, 1, 0, 2);
    const out = new Uint32Array(4);
    drawLayer(out, 2, 2, 0, 0, 1, 1, ctx.object.volume, () => packRgba(10, 20, 30, 128));
    expect(out[0]! >>> 24).toBeGreaterThan(0);
    expect(out[0]! >>> 24).toBeLessThan(128);
    expect(out[1]).toBe(packRgba(10, 20, 30, 255));
    expect([out[2], out[3]]).toEqual([0, 0]);
  });

  const stroke = (ctx: TestContext, axis: SliceAxis, at: number, action: 'add' | 'erase') =>
    new SheetStroke(ctx as unknown as ToolController, ctx.object, axis, at, action);

  it('draw a line without gaps in one layer, as one step', () => {
    const ctx = new TestContext();
    const s = stroke(ctx, 2, 3, 'add');
    s.to(0, -1);
    s.to(5, -4);
    s.end();
    const cells = ctx.cells().map((c) => c.split(',').map(Number));
    expect(cells.every((c) => c[2] === 3)).toBe(true);
    expect(new Set(cells.map((c) => c[0])).size).toBe(6);
    expect(ctx.object.volume.get(5, 3, 3)).toBe(5);
    expect(ctx.doc.history.undoDepth).toBe(1);
    ctx.doc.history.undo();
    expect(ctx.object.volume.voxelCount).toBe(0);
  });

  it('use the brush size, and leave nothing behind when dropped', () => {
    const ctx = new TestContext();
    ctx.settings = { ...ctx.settings, brushSize: 3 };
    const s = stroke(ctx, 1, 0, 'add');
    s.to(0, 0);
    expect(ctx.object.volume.voxelCount).toBe(9);
    s.to(20, 0);
    expect(ctx.object.volume.voxelCount).toBe(23 * 3);
    s.end(false);
    expect(ctx.object.volume.voxelCount).toBe(0);
    expect(ctx.doc.history.undoDepth).toBe(0);
  });
});
