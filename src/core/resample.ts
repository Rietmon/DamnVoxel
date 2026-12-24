import { CHUNK_SIZE, CHUNK_VOLUME, indexX, indexY, indexZ, keyX, keyY, keyZ } from './coords';
import type { Transform } from './scene';
import {
  boxToWorld,
  cellToLocal,
  cellToWorld,
  composeTransform,
  invertTransform,
  isOnGrid,
} from './transform';
import { VoxelVolume } from './volume';

/**
 * Voxels of one space in the cells of another. Between placements on the grid every voxel lands
 * on one cell. A free turn has no such map: each cell takes the voxel its middle falls into, so
 * the result has no holes; only this makes new voxels out of a turned object, never the turn.
 */

type Visit = (x: number, y: number, z: number, color: number) => void;

const dense = new Uint16Array(CHUNK_VOLUME);

/** The voxels of a volume placed at `from`, in cells of the space placed at `to` (or the world). */
export function forEachPlacedVoxel(
  volume: VoxelVolume,
  from: Transform,
  to: Transform | null,
  visit: Visit,
): void {
  const t = to ? composeTransform(invertTransform(to), from) : from;
  if (isOnGrid(t)) {
    for (const [key, chunk] of volume.chunks()) {
      chunk.decodeInto(dense);
      const ox = keyX(key) * CHUNK_SIZE;
      const oy = keyY(key) * CHUNK_SIZE;
      const oz = keyZ(key) * CHUNK_SIZE;
      for (let i = 0; i < CHUNK_VOLUME; i++) {
        const c = dense[i]!;
        if (!c) continue;
        const [x, y, z] = cellToWorld(t, ox + indexX(i), oy + indexY(i), oz + indexZ(i));
        visit(x, y, z, c);
      }
    }
    return;
  }
  const bounds = volume.getBounds();
  if (!bounds) return;
  const b = boxToWorld(t, bounds);
  for (let z = b.minZ; z <= b.maxZ; z++)
    for (let y = b.minY; y <= b.maxY; y++)
      for (let x = b.minX; x <= b.maxX; x++) {
        const c = volume.get(...cellToLocal(t, x, y, z));
        if (c) visit(x, y, z, c);
      }
}

/** A volume placed at `from` as voxels of the space placed at `to`. */
export function placedVolume(
  volume: VoxelVolume,
  from: Transform,
  to: Transform | null,
): VoxelVolume {
  const out = new VoxelVolume();
  forEachPlacedVoxel(volume, from, to, (x, y, z, c) => out.set(x, y, z, c));
  out.takeMeshDirty();
  return out;
}
