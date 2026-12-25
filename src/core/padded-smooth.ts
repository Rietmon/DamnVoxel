import { SMOOTH_PAD, smoothIndex } from '../kernels/smooth';
import { CHUNK_SIZE, CHUNK_VOLUME, chunkKey, voxelIndex } from './coords';
import { isClipped, type LocalClip } from './slice';
import type { VolumeReader } from './volume';

const dense = new Uint16Array(CHUNK_VOLUME);

/**
 * `buildPadded` for the smooth surface: chunk (cx, cy, cz) with a shell of SMOOTH_PAD voxels, the
 * input of `kernels/smooth`.
 */
export function buildSmooth(
  volume: VolumeReader,
  cx: number,
  cy: number,
  cz: number,
  out: Uint16Array,
  clip: LocalClip | null = null,
): boolean {
  if (!volume.getChunk(chunkKey(cx, cy, cz))) return false;
  out.fill(0);
  const span = (d: number) =>
    d === 0 ? [0, CHUNK_SIZE] : d < 0 ? [CHUNK_SIZE - SMOOTH_PAD, CHUNK_SIZE] : [0, SMOOTH_PAD];
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = volume.getChunk(chunkKey(cx + dx, cy + dy, cz + dz));
        if (!chunk || chunk.uniform === 0) continue;
        chunk.decodeInto(dense);
        const [x0, x1] = span(dx) as [number, number];
        const [y0, y1] = span(dy) as [number, number];
        const [z0, z1] = span(dz) as [number, number];
        for (let z = z0; z < z1; z++)
          for (let y = y0; y < y1; y++) {
            const row = voxelIndex(0, y, z);
            out.set(
              dense.subarray(row + x0, row + x1),
              smoothIndex(x0 + dx * CHUNK_SIZE, y + dy * CHUNK_SIZE, z + dz * CHUNK_SIZE),
            );
          }
      }
  if (clip) {
    const [ox, oy, oz] = [cx * CHUNK_SIZE, cy * CHUNK_SIZE, cz * CHUNK_SIZE];
    for (let z = -SMOOTH_PAD; z < CHUNK_SIZE + SMOOTH_PAD; z++)
      for (let y = -SMOOTH_PAD; y < CHUNK_SIZE + SMOOTH_PAD; y++)
        for (let x = -SMOOTH_PAD; x < CHUNK_SIZE + SMOOTH_PAD; x++) {
          const i = smoothIndex(x, y, z);
          if (out[i] !== 0 && isClipped(clip, ox + x, oy + y, oz + z)) out[i] = 0;
        }
  }
  return true;
}
