import type { Vec3i } from '../core/coords';
import { cellsOperation, type EditAction } from '../core/operation';
import type { VoxelObject } from '../core/scene';
import { stampCells } from '../core/tools/stamp';
import type { VolumeReader } from '../core/volume';
import { VoxelTransaction } from '../core/voxel-edit';
import type { ToolController } from './tool-controller';

/**
 * Three flat views of the edited object: one layer from above, from the front and from the
 * right, through a common point. Each is a sheet of cells (u to the right, v down) that can be
 * drawn on; the axes lie as in a drawing, so the front view has the same left and right as the
 * object seen from the front.
 */

export type SliceAxis = 0 | 1 | 2;

export const SLICE_VIEWS: readonly { axis: SliceAxis; title: string }[] = [
  { axis: 1, title: 'Top' },
  { axis: 2, title: 'Front' },
  { axis: 0, title: 'Right' },
];

/** The voxel at a cell of the sheet; `at` is the layer. */
export function sheetToCell(axis: SliceAxis, u: number, v: number, at: number): Vec3i {
  if (axis === 1) return [u, at, v];
  return axis === 2 ? [u, -1 - v, at] : [at, -1 - v, -1 - u];
}

/** Where a voxel is on the sheet. */
export function cellToSheet(axis: SliceAxis, [x, y, z]: Readonly<Vec3i>): [number, number] {
  if (axis === 1) return [x, z];
  return axis === 2 ? [x, -1 - y] : [-1 - z, -1 - y];
}

/** Which axis runs across the sheet and which one down it. */
export function sheetAxes(axis: SliceAxis): [SliceAxis, SliceAxis] {
  return axis === 1 ? [0, 2] : axis === 2 ? [0, 1] : [2, 1];
}

/** How strongly the layer behind shows where this one is empty, 0…255. */
const BEHIND_ALPHA = 60;

/**
 * Fills `out` (one RGBA pixel a cell, row by row) with the layer. Where it is empty, the layer
 * behind shows faintly, to draw over.
 */
export function drawLayer(
  out: Uint32Array,
  cols: number,
  rows: number,
  u0: number,
  v0: number,
  axis: SliceAxis,
  at: number,
  reader: VolumeReader,
  color: (id: number) => number,
): void {
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const cell = sheetToCell(axis, u0 + col, v0 + row, at);
      const id = reader.get(...cell);
      let pixel = 0;
      if (id) pixel = (color(id) | 0xff000000) >>> 0;
      else {
        cell[axis]--;
        const behind = reader.get(...cell);
        if (behind) pixel = ((color(behind) & 0xffffff) | (BEHIND_ALPHA << 24)) >>> 0;
      }
      out[row * cols + col] = pixel;
    }
}

const LABELS: Record<EditAction, string> = { add: 'Add', erase: 'Erase', paint: 'Paint' };

/** One stroke on a sheet: a flat brush in the layer, one history step, every modifier applies. */
export class SheetStroke {
  private readonly tx = new VoxelTransaction();
  private last: [number, number] | null = null;

  constructor(
    private readonly tools: ToolController,
    private readonly object: VoxelObject,
    private readonly axis: SliceAxis,
    private readonly at: number,
    private readonly action: EditAction,
  ) {
    tools.setLive(true);
  }

  /** Draws from the last point of the stroke to this cell without gaps. */
  to(u: number, v: number): void {
    const from = this.last ?? [u, v];
    const steps = Math.max(1, Math.abs(u - from[0]), Math.abs(v - from[1]));
    const { brushSize, brushShape, color } = this.tools.settings;
    // A big brush need not stop at every cell.
    const stride = Math.max(1, Math.floor(brushSize / 4));
    const cells: number[] = [];
    for (let i = this.last ? 1 : steps; i <= steps; i++) {
      if (i % stride !== 0 && i !== steps) continue;
      const t = i / steps;
      const cell = sheetToCell(
        this.axis,
        Math.round(from[0] + (u - from[0]) * t),
        Math.round(from[1] + (v - from[1]) * t),
        this.at,
      );
      const options = {
        shape: brushShape,
        mode: 'plane' as const,
        size: brushSize,
        action: this.action,
      };
      for (const c of stampCells(cell, this.axis * 2, cell, options, this.object.volume))
        cells.push(c);
    }
    this.last = [u, v];
    this.tools.apply(cellsOperation(this.action, color, cells), this.tx, this.object);
    this.tools.requestRender();
  }

  end(keep = true): void {
    if (keep) this.tools.commit(this.tx, LABELS[this.action]);
    else this.tx.cancel();
    this.tools.setLive(false);
    this.tools.requestRender();
  }
}
