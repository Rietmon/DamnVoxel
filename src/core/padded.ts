import { PADDED_VOLUME, paddedIndex } from '../kernels/mesher';
import { SMOOTH_PAD, smoothIndex } from '../kernels/smooth';
import { CHUNK_MASK, CHUNK_SIZE, CHUNK_VOLUME, chunkKey, voxelIndex } from './coords';
import { isClipped, type LocalClip } from './slice';
import type { VolumeReader } from './volume';

const dense = new Uint16Array(CHUNK_VOLUME);

export function createPaddedBuffer(): Uint16Array {
  return new Uint16Array(PADDED_VOLUME);
}

/**
 * Fills `out` with chunk (cx, cy, cz) and a one-voxel shell from its 26 neighbours — the input of
 * the mesher. Returns false (leaving `out` undefined) when the chunk does not exist. With a
 * clip (a slice of the view), hidden cells count as empty, so the faces along the cut are meshed
 * and the model reads as solid instead of showing holes.
 */
export function buildPadded(
  volume: VolumeReader,
  cx: number,
  cy: number,
  cz: number,
  out: Uint16Array,
  clip: LocalClip | null = null,
): boolean {
  const center = volume.getChunk(chunkKey(cx, cy, cz));
  if (!center) return false;
  out.fill(0);
  center.decodeInto(dense);
  for (let z = 0; z < CHUNK_SIZE; z++)
    for (let y = 0; y < CHUNK_SIZE; y++) {
      const row = voxelIndex(0, y, z);
      out.set(dense.subarray(row, row + CHUNK_SIZE), paddedIndex(0, y, z));
    }

  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const chunk = volume.getChunk(chunkKey(cx + dx, cy + dy, cz + dz));
        if (!chunk) continue;
        // Along each axis: offset −1 takes the neighbour's last layer, +1 its first, 0 all.
        const x0 = dx === 0 ? 0 : dx < 0 ? CHUNK_MASK : 0;
        const x1 = dx === 0 ? CHUNK_MASK : x0;
        const y0 = dy === 0 ? 0 : dy < 0 ? CHUNK_MASK : 0;
        const y1 = dy === 0 ? CHUNK_MASK : y0;
        const z0 = dz === 0 ? 0 : dz < 0 ? CHUNK_MASK : 0;
        const z1 = dz === 0 ? CHUNK_MASK : z0;
        const uniform = chunk.uniform;
        for (let z = z0; z <= z1; z++)
          for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
              out[paddedIndex(x + dx * CHUNK_SIZE, y + dy * CHUNK_SIZE, z + dz * CHUNK_SIZE)] =
                uniform >= 0 ? uniform : chunk.get(voxelIndex(x, y, z));
            }
      }
  if (clip) clipPadded(out, [cx * CHUNK_SIZE, cy * CHUNK_SIZE, cz * CHUNK_SIZE], clip);
  return true;
}

/** Empties the layers of a padded block that a clip hides. */
function clipPadded(out: Uint16Array, origin: readonly number[], clip: LocalClip): void {
  const a = clip.axis;
  const u = (a + 1) % 3;
  const v = (a + 2) % 3;
  if (clip.plane) {
    for (let z = -1; z <= CHUNK_SIZE; z++)
      for (let y = -1; y <= CHUNK_SIZE; y++)
        for (let x = -1; x <= CHUNK_SIZE; x++)
          if (isClipped(clip, origin[0]! + x, origin[1]! + y, origin[2]! + z))
            out[paddedIndex(x, y, z)] = 0;
    return;
  }
  const at = [0, 0, 0];
  for (let i = -1; i <= CHUNK_SIZE; i++) {
    at[a] = origin[a]! + i;
    if (!isClipped(clip, at[0]!, at[1]!, at[2]!)) continue;
    // One 34 × 34 layer across the other two axes, in padded coordinates.
    at[a] = i;
    for (let j = -1; j <= CHUNK_SIZE; j++) {
      at[u] = j;
      for (let k = -1; k <= CHUNK_SIZE; k++) {
        at[v] = k;
        out[paddedIndex(at[0]!, at[1]!, at[2]!)] = 0;
      }
    }
  }
}

/**
 * The same for the smooth surface: chunk (cx, cy, cz) with a shell of SMOOTH_PAD voxels, the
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
