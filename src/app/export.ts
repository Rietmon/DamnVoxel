import { alpha, blue, green, red } from '../core/color';
import { FACE_NORMALS } from '../core/coords';
import type { VoxelDocument } from '../core/document';
import { meshForExport, type QuadMesh, smoothMeshForExport } from '../core/export-mesh';
import { pbrOf } from '../core/materials';
import { colorDifference } from '../core/palette-edit';
import { type Point, pivotOf, worldPivot } from '../core/pivot';
import { forEachPlacedVoxel } from '../core/resample';
import {
  IDENTITY_TRANSFORM,
  type SceneNode,
  type Transform,
  type VoxelObject,
  worldTransform,
} from '../core/scene';
import { closedTriangles, weldSolid } from '../core/solid-mesh';
import { dirToWorld, isOnGrid, localToWorld, turnOf } from '../core/transform';
import { VoxelVolume } from '../core/volume';
import { godotAddon } from '../formats/godot-addon';
import {
  type ExportColors,
  type MeshPart,
  writeGltf,
  writeObj,
  writePly,
  writeStl,
} from '../formats/mesh-formats';
import { type PrintModel, write3mf } from '../formats/threemf';
import {
  type ExportAxes,
  type ExportFile,
  type ExportSettings,
  fileBase,
  formatColors,
} from './export-settings';
import { gltfScene, nodePlacement, withGroups } from './gltf-scene';

export {
  DEFAULT_EXPORT,
  type ExportSettings,
  fileBase,
  formatColors,
  MESH_FORMATS,
  vetExport,
} from './export-settings';

/**
 * Mesh export (docs/formats.md, “Mesh export”): the chosen objects as they stand in the
 * world, into one file or a file each, moved to a pivot, scaled, turned to the file's axes, and
 * named by a template.
 */

/** The palette as the writers want it. */
export function exportColors(doc: VoxelDocument): ExportColors {
  const p = doc.palette;
  return {
    rgba: (id) => {
      const c = p.color(id);
      return [red(c), green(c), blue(c), alpha(c)];
    },
    pbr: (id) => pbrOf(p.entry(id)),
  };
}

/** Meshes of volumes, each made once: linked copies share their voxels. */
class Surfaces {
  private readonly known = new Map<VoxelVolume, QuadMesh>();

  constructor(private readonly smooth: boolean) {}

  of(volume: VoxelVolume): QuadMesh {
    let mesh = this.known.get(volume);
    if (!mesh) {
      mesh = this.smooth ? smoothMeshForExport(volume) : meshForExport(volume);
      this.known.set(volume, mesh);
    }
    return mesh;
  }
}

/** Order of a quad's corners after a reflection, which turns it inside out. */
const FLIPPED = [0, 3, 2, 1] as const;

/** Quads through a placement: corners moved, normals turned with it. */
function placedPart(name: string, mesh: QuadMesh, t: Transform): MeshPart {
  const mirrored = turnOf(t).mirrored;
  const positions = new Float32Array(mesh.count * 12);
  const normals = new Float32Array(mesh.count * 3);
  const cornerNormals = mesh.normals ? new Float32Array(mesh.count * 12) : undefined;
  for (let q = 0; q < mesh.count; q++) {
    for (let c = 0; c < 4; c++) {
      const o = (q * 4 + (mirrored ? FLIPPED[c]! : c)) * 3;
      const to = (q * 4 + c) * 3;
      const p = mesh.positions;
      positions.set(localToWorld(t, p[o]!, p[o + 1]!, p[o + 2]!), to);
      const n = mesh.normals;
      if (n) cornerNormals!.set(dirToWorld(t, n[o]!, n[o + 1]!, n[o + 2]!), to);
    }
    const n = FACE_NORMALS[mesh.faces[q]!]!;
    normals.set(dirToWorld(t, n[0], n[1], n[2]), q * 3);
  }
  return {
    name,
    positions,
    normals,
    colors: mesh.colors,
    count: mesh.count,
    ...(cornerNormals ? { cornerNormals } : {}),
  };
}

type Placement = (x: number, y: number, z: number) => [number, number, number];

/** From the world to the file: the origin moved, the axes turned, the size scaled. */
function toFile(origin: Point, scale: number, axes: ExportAxes): Placement {
  // Y up to Z up: a quarter turn about X, (x, y, z) → (x, −z, y).
  return (x, y, z) => {
    const p = [(x - origin[0]) * scale, (y - origin[1]) * scale, (z - origin[2]) * scale];
    return axes === 'z-up' ? [p[0]!, -p[2]!, p[1]!] : [p[0]!, p[1]!, p[2]!];
  };
}

function mapPoints(points: Float32Array, f: Placement): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3)
    out.set(f(points[i]!, points[i + 1]!, points[i + 2]!), i);
  return out;
}

/** The world point that becomes the file's origin. */
function originOf(
  objects: readonly VoxelObject[],
  surfaces: Surfaces,
  pivot: ExportSettings['pivot'],
): Point {
  if (pivot === 'world') return [0, 0, 0];
  // The pivot of one object; several have none in common but the scene's.
  if (pivot === 'own') return objects.length === 1 ? worldPivot(objects[0]!) : [0, 0, 0];
  const { min, max } = extent(objects, surfaces);
  if (min[0] === Infinity) return [0, 0, 0];
  return [
    (min[0]! + max[0]!) / 2,
    pivot === 'bottom' ? min[1]! : (min[1]! + max[1]!) / 2,
    (min[2]! + max[2]!) / 2,
  ];
}

function extent(objects: readonly VoxelObject[], surfaces: Surfaces) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const o of objects) {
    const t = worldTransform(o);
    const { positions } = surfaces.of(o.volume);
    for (let i = 0; i < positions.length; i += 3)
      localToWorld(t, positions[i]!, positions[i + 1]!, positions[i + 2]!).forEach((v, a) => {
        min[a] = Math.min(min[a]!, v);
        max[a] = Math.max(max[a]!, v);
      });
  }
  return { min, max };
}

/** A mesh for a glTF node: vertices from the node's pivot, in file units. */
const nodeMesh =
  (surfaces: Surfaces, scale: number) =>
  (volume: VoxelVolume, name: string, pivot: Point): MeshPart | null => {
    const mesh = surfaces.of(volume);
    if (mesh.count === 0) return null;
    const part = placedPart(name, mesh, IDENTITY_TRANSFORM);
    return { ...part, positions: mapPoints(part.positions, toFile(pivot, scale, 'y-up')) };
  };

/** The files of one mesh file's worth of objects. */
function filesFor(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  base: string,
  s: ExportSettings,
  surfaces: Surfaces,
): ExportFile[] {
  const colors = exportColors(doc);
  const mode = formatColors(s.format) === 'choice' ? s.colors : 'vertex';
  if (s.format === '3mf')
    return [{ name: `${base}.3mf`, data: write3mf(printModels(doc, objects, base, s), base) }];
  const origin = originOf(objects, surfaces, s.pivot);
  if (s.format === 'glb' || s.format === 'gltf') {
    const scene = gltfScene(doc, objects, {
      origin,
      scale: s.scale,
      alone: s.separate,
      mesh: nodeMesh(surfaces, s.scale),
    });
    const binary = s.format === 'glb';
    return [{ name: `${base}.${s.format}`, data: writeGltf(scene, colors, mode, binary) }];
  }
  const put = toFile(origin, s.scale, s.axes);
  if (s.format === 'stl') {
    const parts = objects.map((o) => mapPoints(worldSoup(o, surfaces.of(o.volume)), put));
    return [{ name: `${base}.stl`, data: writeStl(parts) }];
  }
  const turn = toFile([0, 0, 0], 1, s.axes);
  const parts = objects.map((o) => {
    const p = placedPart(o.name, surfaces.of(o.volume), worldTransform(o));
    return {
      ...p,
      positions: mapPoints(p.positions, put),
      normals: mapPoints(p.normals, turn),
      ...(p.cornerNormals ? { cornerNormals: mapPoints(p.cornerNormals, turn) } : {}),
    };
  });
  if (s.format === 'ply') return [{ name: `${base}.ply`, data: writePly(parts, colors) }];
  const o = writeObj(parts, colors, mode, base);
  const files: ExportFile[] = [{ name: `${base}.obj`, data: new TextEncoder().encode(o.obj) }];
  if (o.mtl) files.push({ name: `${base}.mtl`, data: new TextEncoder().encode(o.mtl) });
  if (o.png) files.push({ name: `${base}.png`, data: o.png });
  return files;
}

/** An object's surface as closed triangles in the world. */
function worldSoup(object: VoxelObject, mesh: QuadMesh): Float32Array {
  const t = worldTransform(object);
  const soup = mapPoints(closedTriangles(mesh), (x, y, z) => localToWorld(t, x, y, z));
  if (turnOf(t).mirrored)
    for (let i = 0; i < soup.length; i += 9) {
      const b = soup.slice(i + 3, i + 6);
      soup.copyWithin(i + 3, i + 6, i + 9);
      soup.set(b, i + 6);
    }
  return soup;
}

/**
 * Which colour each used one becomes when at most `limit` may stay (0: all): the two that differ
 * least go together, the rarer one into the other, again and again.
 */
export function mergeColors(
  counts: ReadonlyMap<number, number>,
  color: (id: number) => number,
  limit: number,
): Map<number, number> {
  const to = new Map([...counts.keys()].map((id) => [id, id]));
  const weight = new Map(counts);
  const apart = new Map<number, number>();
  if (limit > 0 && weight.size > limit)
    for (const a of counts.keys())
      for (const b of counts.keys())
        apart.set(a * 65536 + b, colorDifference(color(a), color(b)) ** 2);
  while (limit > 0 && weight.size > limit) {
    let best = Infinity;
    let pair: [number, number] = [0, 0];
    const ids = [...weight.keys()];
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i]!, ids[j]!];
        const [m, n] = [weight.get(a)!, weight.get(b)!];
        const cost = apart.get(a * 65536 + b)! * ((m * n) / (m + n));
        if (cost < best) {
          best = cost;
          pair = m >= n ? [a, b] : [b, a];
        }
      }
    const [stays, goes] = pair;
    weight.set(stays, weight.get(stays)! + weight.get(goes)!);
    weight.delete(goes);
    for (const [id, now] of to) if (now === goes) to.set(id, stays);
  }
  return to;
}

/**
 * The scene for a printer: a closed mesh per colour. Objects on the voxel grid become one solid
 * (where two overlap, the later one wins); a freely turned object is a model of its own.
 */
function printModels(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  name: string,
  s: ExportSettings,
): PrintModel[] {
  const joint = new VoxelVolume();
  const solids: { name: string; volume: VoxelVolume; t: Transform }[] = [];
  for (const o of objects) {
    const t = worldTransform(o);
    if (isOnGrid(t)) forEachPlacedVoxel(o.volume, t, null, (x, y, z, id) => joint.set(x, y, z, id));
    else solids.push({ name: o.name, volume: o.volume, t });
  }
  if (!joint.isEmpty) solids.unshift({ name, volume: joint, t: IDENTITY_TRANSFORM });

  const counts = new Map<number, number>();
  for (const { volume } of solids)
    forEachPlacedVoxel(volume, IDENTITY_TRANSFORM, null, (_x, _y, _z, id) => {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    });
  const merged = mergeColors(counts, (id) => doc.palette.color(id), s.colorLimit);

  const pieces = solids.map(({ name, volume, t }) => {
    const byColor = new Map<number, VoxelVolume>();
    forEachPlacedVoxel(volume, IDENTITY_TRANSFORM, null, (x, y, z, id) => {
      const c = merged.get(id)!;
      let v = byColor.get(c);
      if (!v) {
        v = new VoxelVolume();
        byColor.set(c, v);
      }
      v.set(x, y, z, c);
    });
    const mirrored = turnOf(t).mirrored;
    return {
      name,
      parts: [...byColor]
        .sort((a, b) => a[0] - b[0])
        .map(([id, v]) => {
          const { vertices, triangles } = weldSolid(closedTriangles(meshForExport(v)));
          if (mirrored)
            for (let i = 0; i < triangles.length; i += 3)
              [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2]!, triangles[i + 1]!];
          return {
            id,
            vertices: mapPoints(vertices, (x, y, z) => {
              const w = localToWorld(t, x, y, z);
              return toFile([0, 0, 0], s.scale, 'z-up')(...w);
            }),
            triangles,
          };
        }),
    };
  });
  // The format wants models at positive coordinates: on the plate, from its corner.
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  for (const p of pieces)
    for (const { vertices } of p.parts)
      vertices.forEach((v, i) => {
        min[i % 3] = Math.min(min[i % 3]!, v);
      });
  return pieces.map((p) => ({
    name: p.name,
    parts: p.parts.map(({ id, vertices, triangles }) => {
      const c = doc.palette.color(id);
      return {
        name: `${p.name} ${id}`,
        color: [red(c), green(c), blue(c)] as const,
        vertices: mapPoints(vertices, (x, y, z) => [x - min[0], y - min[1], z - min[2]]),
        triangles,
      };
    }),
  }));
}

/** A placed node of a level map. */
interface LevelNode {
  name: string;
  position: number[];
  /** Quaternion x, y, z, w. */
  rotation: number[];
  scale: number[];
  /** Index into `models`; a group has none. */
  model?: number;
  children?: LevelNode[];
}

/**
 * A level: a GLB per distinct model, standing on its pivot, and a map of where each one goes.
 * Linked copies are one model placed several times, so an engine draws them as instances.
 */
function levelFiles(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  base: string,
  s: ExportSettings,
  surfaces: Surfaces,
): ExportFile[] {
  const colors = exportColors(doc);
  const keep = withGroups(doc, objects);
  const models: { name: string; file: string }[] = [];
  const files: ExportFile[] = [];
  const known = new Map<string, number>();
  const ids = new Map<VoxelVolume, number>();
  const idOf = (v: VoxelVolume) => {
    if (!ids.has(v)) ids.set(v, ids.size);
    return ids.get(v)!;
  };
  const taken = new Set<string>();
  const modelOf = (o: VoxelObject): number => {
    const frames = [...(o.keys?.volumes ?? [])].map(([f, v]) => `${f}:${idOf(v)}`);
    const key = `${idOf(o.volume)}|${pivotOf(o).join()}|${frames.join()}`;
    let i = known.get(key);
    if (i !== undefined) return i;
    const plain = fileBase('{object}', '', o.name, 1);
    let name = plain;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${plain} ${n}`;
    taken.add(name.toLowerCase());
    // The model by itself: where it stands is the map's business.
    const scene = gltfScene(doc, [o], {
      origin: [0, 0, 0],
      scale: s.scale,
      model: true,
      mesh: nodeMesh(surfaces, s.scale),
    });
    const file = `models/${name}.glb`;
    files.push({ name: file, data: writeGltf(scene, colors, s.colors, true) });
    i = models.push({ name: o.name, file }) - 1;
    known.set(key, i);
    return i;
  };
  const place = (n: SceneNode, parent: Point, base?: Transform): LevelNode => {
    const { translation, rotation, scale } = nodePlacement(n, parent, s.scale, base);
    const at = { name: n.name, position: translation, rotation, scale };
    if (n.kind === 'object') return { ...at, model: modelOf(n) };
    const pivot = pivotOf(n);
    return {
      ...at,
      children: n.children.filter((c) => keep.has(c)).map((c) => place(c, pivot)),
    };
  };
  const root = doc.scene.root;
  const origin = originOf(objects, surfaces, s.pivot);
  const nodes = root.children
    .filter((n) => keep.has(n))
    .map((n) => place(n, origin, root.transform));
  const map = { format: 'damnvoxel-level', version: 1, name: base, up: 'y', models, nodes };
  return [
    { name: `${base}.voxlevel`, data: new TextEncoder().encode(JSON.stringify(map, null, 1)) },
    ...files,
    ...godotAddon(),
  ];
}

/**
 * The files of an export, and how many quads the scene in them has. A level always comes as
 * several files.
 */
export function exportMeshes(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  docName: string,
  s: ExportSettings,
): { files: ExportFile[]; quads: number } {
  const surfaces = new Surfaces(s.smooth && s.format !== '3mf');
  const live = objects.filter((o) => surfaces.of(o.volume).count > 0);
  const quads = live.reduce((n, o) => n + surfaces.of(o.volume).count, 0);
  if (live.length === 0) return { files: [], quads: 0 };
  const all = fileBase(s.names, docName, docName, 1);
  if (s.format === 'level') return { files: levelFiles(doc, live, all, s, surfaces), quads };
  if (!s.separate) return { files: filesFor(doc, live, all, s, surfaces), quads };
  // One file each: names must differ, so a template without a per-object token gets a number.
  const template = /\{object\}|\{n\}/.test(s.names) ? s.names : `${s.names}-{n}`;
  const files = live.flatMap((o, i) =>
    filesFor(doc, [o], fileBase(template, docName, o.name, i + 1), s, surfaces),
  );
  return { files, quads };
}
