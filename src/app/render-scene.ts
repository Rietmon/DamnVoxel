import type { VoxelDocument } from '../core/document';
import { pbrOf } from '../core/materials';
import { forEachPlacedVoxel } from '../core/resample';
import { IDENTITY_TRANSFORM, isHidden, worldTransform } from '../core/scene';
import { boxCorners, boxToWorld, dirToWorld, invertTransform, isOnGrid } from '../core/transform';
import type { Box, VoxelVolume } from '../core/volume';
import type { MaterialRow, RenderSettings, SceneGrid } from '../render/render-settings';

export type { RenderSettings } from '../render/render-settings';

/** Most cells the render grid may have: 64 million (128 MB on the GPU). */
export const RENDER_CELL_LIMIT = 64 * 1024 * 1024;

/** Objects with a free turn the tracer keeps apart; more would slow every ray down. */
export const TURNED_LIMIT = 48;
/** Blocks are laid out in the texture in rows of about this many cells. */
const ROW = 512;

/**
 * The visible voxels of the scene as blocks of palette ids for the path tracer. Objects on the
 * grid share one block; a freely turned one has its own, whole voxels and all, and rays are
 * turned into it. Past {@link TURNED_LIMIT} turned objects are resampled into the shared block.
 * Null when there is nothing, or too much.
 */
export function sceneGrid(doc: VoxelDocument): SceneGrid | 'empty' | 'too-big' {
  const objects = doc.scene
    .objects()
    .filter((o) => !isHidden(o) && o.volume.voxelCount > 0)
    .map((o) => ({ volume: o.volume, t: worldTransform(o) }));
  if (objects.length === 0) return 'empty';
  const turned = objects.filter((o) => !isOnGrid(o.t)).slice(0, TURNED_LIMIT);
  const shared = objects.filter((o) => !turned.includes(o));

  interface Block {
    size: [number, number, number];
    offset: [number, number, number];
    toCells: number[];
    fill: (put: (x: number, y: number, z: number, c: number) => void) => void;
  }
  const blocks: Block[] = [];
  const sizeOf = (b: Box): [number, number, number] => [
    b.maxX - b.minX + 1,
    b.maxY - b.minY + 1,
    b.maxZ - b.minZ + 1,
  ];
  if (shared.length > 0) {
    const b = shared
      .map((o) => boxToWorld(o.t, o.volume.getBounds()!))
      .reduce((a, c) => ({
        minX: Math.min(a.minX, c.minX),
        minY: Math.min(a.minY, c.minY),
        minZ: Math.min(a.minZ, c.minZ),
        maxX: Math.max(a.maxX, c.maxX),
        maxY: Math.max(a.maxY, c.maxY),
        maxZ: Math.max(a.maxZ, c.maxZ),
      }));
    blocks.push({
      size: sizeOf(b),
      offset: [0, 0, 0],
      toCells: [1, 0, 0, -b.minX, 0, 1, 0, -b.minY, 0, 0, 1, -b.minZ],
      fill: (put) => {
        for (const o of shared)
          forEachPlacedVoxel(o.volume, o.t, null, (x, y, z, c) =>
            put(x - b.minX, y - b.minY, z - b.minZ, c),
          );
      },
    });
  }
  // Copies of one model share its block.
  const byVolume = new Map<VoxelVolume, Block>();
  for (const { volume, t } of turned) {
    const b = volume.getBounds()!;
    const back = invertTransform(t);
    const columns = [
      dirToWorld(back, 1, 0, 0),
      dirToWorld(back, 0, 1, 0),
      dirToWorld(back, 0, 0, 1),
      [back.x - b.minX, back.y - b.minY, back.z - b.minZ],
    ];
    const toCells = [0, 1, 2].flatMap((row) => columns.map((c) => c[row]!));
    const known = byVolume.get(volume);
    const block: Block = {
      size: sizeOf(b),
      // One array for every copy: laying the block out places them all.
      offset: known?.offset ?? [0, 0, 0],
      toCells,
      fill: known
        ? () => {}
        : (put) =>
            forEachPlacedVoxel(volume, IDENTITY_TRANSFORM, null, (x, y, z, c) =>
              put(x - b.minX, y - b.minY, z - b.minZ, c),
            ),
    };
    if (!known) byVolume.set(volume, block);
    blocks.push(block);
  }

  // Rows along x, rows into a layer along y, layers along z.
  const own = blocks.filter((b, i) => blocks.findIndex((c) => c.offset === b.offset) === i);
  if (own.reduce((n, { size: s }) => n + s[0] * s[1] * s[2], 0) > RENDER_CELL_LIMIT)
    return 'too-big';
  const width = Math.max(ROW, ...own.map((b) => b.size[0]));
  const height = Math.max(ROW, ...own.map((b) => b.size[1]));
  let [x, y, z, rowHeight, layerDepth] = [0, 0, 0, 0, 0];
  const size: [number, number, number] = [1, 1, 1];
  for (const b of own) {
    if (x + b.size[0] > width) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    if (y + b.size[1] > height) {
      x = 0;
      y = 0;
      z += layerDepth;
      rowHeight = 0;
      layerDepth = 0;
    }
    b.offset.splice(0, 3, x, y, z);
    x += b.size[0];
    rowHeight = Math.max(rowHeight, b.size[1]);
    layerDepth = Math.max(layerDepth, b.size[2]);
    for (let a = 0; a < 3; a++) size[a] = Math.max(size[a]!, b.offset[a]! + b.size[a]!);
  }
  if (size[0] * size[1] * size[2] > RENDER_CELL_LIMIT) return 'too-big';
  const cells = new Uint16Array(size[0] * size[1] * size[2]);
  for (const b of own) {
    const [ox, oy, oz] = b.offset;
    b.fill((cx, cy, cz, c) => {
      cells[cx + ox + size[0] * (cy + oy + size[1] * (cz + oz))] = c;
    });
  }
  return {
    size,
    cells,
    parts: blocks.map((b) => ({ offset: b.offset, size: b.size, toCells: b.toCells })),
    ground: Math.min(...objects.map((o) => boxCorners(o.t, o.volume.getBounds()!).min[1])),
  };
}

/**
 * The settings that decide what the samples hold. The rest — exposure, bloom, the film curve,
 * denoising, the sample count — only change how the samples show, so the picture carries on.
 */
export function lightKey(s: RenderSettings): string {
  return JSON.stringify({
    ...s,
    exposure: 0,
    bloom: 0,
    tonemap: 'aces',
    denoise: false,
    samples: 0,
  });
}

/** Material terms of every palette id (index = id). */
export function materialRows(doc: VoxelDocument): MaterialRow[] {
  const p = doc.palette;
  const rows: MaterialRow[] = [
    {
      metallic: 0,
      roughness: 1,
      transmission: 0,
      emission: 0,
      ior: 1.5,
      volume: null,
      density: 0,
    },
  ];
  for (let id = 1; id <= p.size; id++) {
    const m = pbrOf(p.entry(id));
    rows.push({
      metallic: m.metallic,
      roughness: m.roughness,
      transmission: m.transmission,
      emission: m.emissiveStrength,
      ior: m.ior,
      volume: m.volume,
      density: m.density,
    });
  }
  return rows;
}
