import type { QuadMesh } from './export-mesh';

/**
 * Meshes as printers want them: closed. Greedy merging leaves corners of one rectangle in the
 * middle of another's edge; here every edge is split at every corner on it, so each piece of an
 * edge belongs to faces on both sides. A pure function over typed arrays.
 */

/** Triangles with corners of their own: x, y, z of three corners each. */
export type Triangles = Float32Array;

/** The quads as triangles without corners on edges. */
export function closedTriangles(mesh: QuadMesh): Triangles {
  const out: number[] = [];
  const at = (q: number, c: number) => (q * 4 + c) * 3;
  const p = mesh.positions;
  if (mesh.normals) {
    // A smooth surface has one quad per voxel face: nothing to split.
    for (let q = 0; q < mesh.count; q++)
      for (const c of [0, 1, 2, 0, 2, 3]) {
        const o = at(q, c);
        out.push(p[o]!, p[o + 1]!, p[o + 2]!);
      }
    return new Float32Array(out);
  }
  const corners = new Set<string>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (let i = 0; i < mesh.count * 12; i += 3) corners.add(key(p[i]!, p[i + 1]!, p[i + 2]!));
  for (let q = 0; q < mesh.count; q++) {
    const ring: number[][] = [];
    for (let c = 0; c < 4; c++) {
      const a = [0, 1, 2].map((k) => p[at(q, c) + k]!);
      const b = [0, 1, 2].map((k) => p[at(q, (c + 1) % 4) + k]!);
      const axis = a.findIndex((v, k) => v !== b[k]);
      ring.push(a);
      const step = Math.sign(b[axis]! - a[axis]!);
      for (let v = a[axis]! + step; v !== b[axis]!; v += step) {
        const m = [...a];
        m[axis] = v;
        if (corners.has(key(m[0]!, m[1]!, m[2]!))) ring.push(m);
      }
    }
    if (ring.length === 4) {
      for (const c of [0, 1, 2, 0, 2, 3]) out.push(...ring[c]!);
      continue;
    }
    // From the middle: corners along one edge would make flat triangles between themselves.
    const middle = [0, 1, 2].map((k) => (p[at(q, 0) + k]! + p[at(q, 2) + k]!) / 2);
    ring.forEach((a, i) => {
      out.push(...middle, ...a, ...ring[(i + 1) % ring.length]!);
    });
  }
  return new Float32Array(out);
}

export interface IndexedMesh {
  /** x, y, z each. */
  vertices: Float32Array;
  /** Three vertices per triangle, counter-clockwise from outside. */
  triangles: Uint32Array;
}

/**
 * Closed triangles with shared vertices, where every edge belongs to exactly two of them. Voxels
 * that touch along an edge or at a corner only would share it between four and more: those get
 * vertices of their own, so each solid stays whole.
 */
export function weldSolid(soup: Triangles): IndexedMesh {
  const { mesh, crowded } = weld(soup);
  // Solids that touch along an edge and join at both of its ends still share it: a vertex in its
  // middle belongs to one side only and takes them apart.
  return crowded.size === 0 ? mesh : weld(splitEdges(soup, crowded)).mesh;
}

const edgeKey = (soup: Triangles, c: number, d: number) => {
  const a = `${soup[c * 3]},${soup[c * 3 + 1]},${soup[c * 3 + 2]}`;
  const b = `${soup[d * 3]},${soup[d * 3 + 1]},${soup[d * 3 + 2]}`;
  return a < b ? `${a}|${b}` : `${b}|${a}`;
};

/** Puts a corner in the middle of the given edges; triangles there fan out from their middle. */
function splitEdges(soup: Triangles, edges: ReadonlySet<string>): Triangles {
  const out: number[] = [];
  const at = (c: number) => [soup[c * 3]!, soup[c * 3 + 1]!, soup[c * 3 + 2]!];
  const middle = (...p: number[][]) =>
    [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k]!, 0) / p.length);
  for (let t = 0; t < soup.length / 3; t += 3) {
    const ring: number[][] = [];
    for (let e = 0; e < 3; e++) {
      const [c, d] = [t + e, t + ((e + 1) % 3)];
      ring.push(at(c));
      if (edges.has(edgeKey(soup, c, d))) ring.push(middle(at(c), at(d)));
    }
    if (ring.length === 3) {
      out.push(...ring.flat());
      continue;
    }
    const centre = middle(at(t), at(t + 1), at(t + 2));
    ring.forEach((a, i) => {
      out.push(...centre, ...a, ...ring[(i + 1) % ring.length]!);
    });
  }
  return new Float32Array(out);
}

/** The mesh, and the edges that more than two triangles still share. */
function weld(soup: Triangles): { mesh: IndexedMesh; crowded: Set<string> } {
  const corners = soup.length / 3;
  const points = new Map<string, number>();
  const point = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) {
    const k = `${soup[c * 3]},${soup[c * 3 + 1]},${soup[c * 3 + 2]}`;
    let id = points.get(k);
    if (id === undefined) {
      id = points.size;
      points.set(k, id);
    }
    point[c] = id;
  }
  const parent = Uint32Array.from({ length: corners }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[i] !== r) {
      const up = parent[i]!;
      parent[i] = r;
      i = up;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  /** Triangle edges by their two points: the corner an edge starts from. */
  const edges = new Map<string, number[]>();
  for (let t = 0; t < corners; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = point[t + e]!;
      const b = point[t + ((e + 1) % 3)]!;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      const list = edges.get(k);
      if (list) list.push(t + e);
      else edges.set(k, [t + e]);
    }
  const after = (c: number) => (c % 3 === 2 ? c - 2 : c + 1);
  const join = (c: number, d: number) => {
    // The two run against each other: the start of one is the end of the other.
    union(c, after(d));
    union(after(c), d);
  };
  for (const list of edges.values()) {
    if (list.length === 2) {
      join(list[0]!, list[1]!);
      continue;
    }
    for (const [c, d] of aroundEdge(soup, point, list)) join(c, d);
  }

  const index = new Map<number, number>();
  const vertices: number[] = [];
  const triangles = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) {
    const r = find(c);
    let v = index.get(r);
    if (v === undefined) {
      v = index.size;
      index.set(r, v);
      vertices.push(soup[c * 3]!, soup[c * 3 + 1]!, soup[c * 3 + 2]!);
    }
    triangles[c] = v;
  }
  const crowded = new Set<string>();
  for (const list of edges.values()) {
    if (list.length === 2) continue;
    const seen = new Set<string>();
    for (const c of list) {
      const [a, b] = [triangles[c]!, triangles[after(c)]!];
      // Each side runs the edge once in either direction; a second time means it is shared.
      const k = `${a},${b}`;
      if (seen.has(k)) crowded.add(edgeKey(soup, c, after(c)));
      seen.add(k);
    }
  }
  return { mesh: { vertices: new Float32Array(vertices), triangles }, crowded };
}

/** Pairs the triangles around one edge so that each pair has solid between them. */
function aroundEdge(soup: Triangles, point: Uint32Array, list: readonly number[]): number[][] {
  const at = (c: number) => [soup[c * 3]!, soup[c * 3 + 1]!, soup[c * 3 + 2]!] as const;
  const after = (c: number) => (c % 3 === 2 ? c - 2 : c + 1);
  const first = list[0]!;
  const from = point[first]!;
  const a = at(first);
  const b = at(after(first));
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...(d as [number, number, number]));
  for (let k = 0; k < 3; k++) d[k] = d[k]! / len;
  // Two directions across the edge.
  const x = Math.abs(d[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (p: readonly number[], q: readonly number[]) => [
    p[1]! * q[2]! - p[2]! * q[1]!,
    p[2]! * q[0]! - p[0]! * q[2]!,
    p[0]! * q[1]! - p[1]! * q[0]!,
  ];
  const v = cross(d, x);
  const u = cross(v, d);
  const turn = list
    .map((c) => {
      const o = at(after(after(c)));
      const e = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
      const dot = (p: readonly number[]) => e[0]! * p[0]! + e[1]! * p[1]! + e[2]! * p[2]!;
      return { c, forward: point[c] === from, angle: Math.atan2(dot(v), dot(u)) };
    })
    .sort((p, q) => p.angle - q.angle);
  // Outside lies towards growing angles for a triangle that runs along the edge, so its solid
  // ends at the one before it.
  const pairs: number[][] = [];
  turn.forEach((t, i) => {
    if (!t.forward) return;
    const mate = turn[(i + turn.length - 1) % turn.length]!;
    if (!mate.forward) pairs.push([t.c, mate.c]);
  });
  return pairs;
}
