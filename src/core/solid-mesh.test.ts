import { describe, expect, it } from 'vitest';
import { meshForExport, smoothMeshForExport } from './export-mesh';
import { closedTriangles, type Triangles, weldSolid } from './solid-mesh';
import { VoxelVolume } from './volume';

/** Edges that do not run both ways the same number of times. */
function openEdges(t: Triangles): number {
  const count = new Map<string, number>();
  for (let i = 0; i < t.length; i += 9)
    for (let e = 0; e < 3; e++) {
      const a = [...t.subarray(i + e * 3, i + e * 3 + 3)].join();
      const f = (e + 1) % 3;
      const b = [...t.subarray(i + f * 3, i + f * 3 + 3)].join();
      const [k, by] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
      count.set(k, (count.get(k) ?? 0) + by);
    }
  return [...count.values()].filter((n) => n !== 0).length;
}

function volumeOf(t: Triangles): number {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [...t.subarray(i, i + 9)] as number[];
    v +=
      ax! * (by! * cz! - bz! * cy!) + ay! * (bz! * cx! - bx! * cz!) + az! * (bx! * cy! - by! * cx!);
  }
  return v / 6;
}

/** A lumpy blob over chunk borders along x and z, in a few colours. */
function blob(): VoxelVolume {
  const v = new VoxelVolume();
  for (let x = -5; x < 37; x++)
    for (let y = 0; y < 14; y++)
      for (let z = 27; z < 37; z++)
        if ((x * 7 + y * 13 + z * 5) % 11 > y / 2)
          v.set(x, y, z, 1 + (((x >> 2) + (y >> 1) + (z >> 3)) & 3));
  return v;
}

describe('closed meshes', () => {
  it('split merged faces at every corner on their edges', () => {
    const v = blob();
    const plain = meshForExport(v);
    const soup = closedTriangles(plain);
    expect(openEdges(soup)).toBe(0);
    expect(volumeOf(soup)).toBeCloseTo(v.voxelCount, 0);
    // Unsplit, the same mesh is open: that is what the splitting is for.
    const raw: number[] = [];
    for (let q = 0; q < plain.count; q++)
      for (const c of [0, 1, 2, 0, 2, 3])
        raw.push(...plain.positions.subarray((q * 4 + c) * 3, (q * 4 + c) * 3 + 3));
    expect(openEdges(new Float32Array(raw))).toBeGreaterThan(0);
  });

  it('give every edge two triangles, also where voxels touch along an edge or at a corner', () => {
    const v = new VoxelVolume();
    v.set(0, 0, 0, 1);
    v.set(1, 1, 0, 1);
    v.set(2, 2, 1, 1);
    for (const [volume, solids] of [
      [v, 3],
      [blob(), 0],
    ] as const)
      for (const mesh of [meshForExport(volume), smoothMeshForExport(volume)]) {
        const { vertices, triangles } = weldSolid(closedTriangles(mesh));
        const edges = new Map<string, number>();
        for (let t = 0; t < triangles.length; t += 3)
          for (let e = 0; e < 3; e++) {
            const [a, b] = [triangles[t + e]!, triangles[t + ((e + 1) % 3)]!];
            const k = a < b ? `${a},${b}` : `${b},${a}`;
            edges.set(k, (edges.get(k) ?? 0) + (a < b ? 1 : 101));
          }
        expect([...edges.values()].every((n) => n === 102)).toBe(true);
        if (solids) expect(vertices.length / 3).toBe(solids * 8);
      }
  });
});

describe('smooth surface', () => {
  it('is closed over chunk borders and keeps flat walls flat', () => {
    expect(openEdges(closedTriangles(smoothMeshForExport(blob())))).toBe(0);
    const v = new VoxelVolume();
    for (let x = 20; x < 50; x++)
      for (let y = 0; y < 12; y++) for (let z = 0; z < 12; z++) v.set(x, y, z, 1);
    const m = smoothMeshForExport(v);
    // The middle of the top stays where it was; the edges come in.
    let flat = 0;
    for (let i = 0; i < m.positions.length; i += 3) {
      const [x, y, z] = [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!];
      if (x > 25 && x < 45 && z > 5 && z < 7 && y > 6) {
        expect(y).toBe(12);
        expect([...m.normals!.subarray(i, i + 3)]).toEqual([0, 1, 0]);
        flat++;
      }
    }
    expect(flat).toBeGreaterThan(50);
    expect(volumeOf(closedTriangles(m))).toBeGreaterThan(v.voxelCount * 0.95);
  });

  it('turns steps into a slope and keeps thin parts', () => {
    const steps = new VoxelVolume();
    for (let x = 0; x < 16; x++)
      for (let y = 0; y <= x; y++) for (let z = 0; z < 16; z++) steps.set(x, y, z, 1);
    const m = smoothMeshForExport(steps);
    for (let i = 0; i < m.positions.length; i += 3) {
      const [x, y, z] = [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!];
      if (z === 8 && x > 5 && x < 11 && y > 4) expect(Math.abs(y - x - 0.5)).toBeLessThan(0.25);
    }
    const post = new VoxelVolume();
    for (let y = 0; y < 10; y++) post.set(0, y, 0, 1);
    const volume = volumeOf(closedTriangles(smoothMeshForExport(post)));
    expect(volume).toBeGreaterThan(4);
  });
});
