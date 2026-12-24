import { animatedNodes, type Clip, placementAt } from '../core/animation';
import type { VoxelDocument } from '../core/document';
import { type Point, pivotOf } from '../core/pivot';
import {
  type GroupNode,
  IDENTITY_TRANSFORM,
  type SceneNode,
  type Transform,
  type VoxelObject,
} from '../core/scene';
import { composeTransform, localToWorld, turnOf } from '../core/transform';
import type { VoxelVolume } from '../core/volume';
import type { GltfChannel, GltfNode, GltfScene, MeshPart } from '../formats/mesh-formats';

/**
 * The scene as glTF holds it: groups and objects as a tree of nodes, each standing on its pivot
 * and turned about it; linked copies share one mesh; every clip of the timeline is an animation.
 * Model frames are nodes under their object, shown and hidden by scale, as glTF has no frames.
 */
export interface GltfOptions {
  /** World point that becomes the file's origin. */
  origin: Point;
  /** Units per voxel. */
  scale: number;
  /** Leave out groups above one object that nothing moves: a file for a single model. */
  alone?: boolean;
  /** One object as a model: at the origin, unturned, with its model frames but no movement. */
  model?: boolean;
  /** Quads of a volume with vertices counted from `pivot` and scaled; null when empty. */
  mesh(volume: VoxelVolume, name: string, pivot: Point): MeshPart | null;
}

const tidy = (v: number) => Math.round(v * 1e6) / 1e6 || 0;

/** A node's placement in its parent as glTF wants it, both standing on their pivots. */
function placement(t: Transform, pivot: Point, parent: Point, scale: number) {
  const at = localToWorld(t, pivot[0], pivot[1], pivot[2]);
  const { turn, mirrored } = turnOf(t);
  return {
    translation: at.map((v, a) => tidy((v - parent[a]!) * scale)),
    rotation: turn.map(tidy),
    // A mirrored node flips its own X, as `turnOf` takes it apart.
    scale: mirrored ? [-1, 1, 1] : [1, 1, 1],
  };
}

/** The placement of one node outside an animation: what a level map writes. */
export function nodePlacement(node: SceneNode, parent: Point, scale: number, base?: Transform) {
  const t = base ? composeTransform(base, node.transform) : node.transform;
  return placement(t, pivotOf(node), parent, scale);
}

/** The given objects and the groups they are in. */
export function withGroups(doc: VoxelDocument, objects: readonly VoxelObject[]): Set<SceneNode> {
  const keep = new Set<SceneNode>();
  for (const o of objects)
    for (let n: SceneNode | null = o; n && n !== doc.scene.root; n = n.parent) keep.add(n);
  return keep;
}

/** Meshes of a file by volume and pivot, so linked copies share theirs. */
class MeshList {
  readonly parts: MeshPart[] = [];
  private readonly index = new Map<VoxelVolume, Map<string, number | null>>();

  constructor(private readonly make: GltfOptions['mesh']) {}

  of(volume: VoxelVolume, name: string, pivot: Point): number | null {
    let byPivot = this.index.get(volume);
    if (!byPivot) {
      byPivot = new Map();
      this.index.set(volume, byPivot);
    }
    const key = pivot.join();
    let i = byPivot.get(key);
    if (i === undefined) {
      const part = this.make(volume, name, pivot);
      i = part ? this.parts.push(part) - 1 : null;
      byPivot.set(key, i);
    }
    return i;
  }
}

interface Placed {
  node: SceneNode;
  out: GltfNode;
  parent: Point;
  base: Transform;
  /** Model frames: the node of each distinct volume. */
  frames: Map<VoxelVolume, GltfNode>;
}

export function gltfScene(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  options: GltfOptions,
): GltfScene {
  const { scale } = options;
  const keep = withGroups(doc, objects);
  const meshes = new MeshList(options.mesh);
  const placed: Placed[] = [];

  const build = (node: SceneNode, parent: Point, base: Transform): GltfNode => {
    const pivot = pivotOf(node);
    const t = composeTransform(base, node.transform);
    const out: GltfNode = { name: node.name, ...placement(t, pivot, parent, scale), children: [] };
    const frames = new Map<VoxelVolume, GltfNode>();
    if (node.kind === 'group') {
      for (const c of node.children)
        if (keep.has(c)) out.children.push(build(c, pivot, IDENTITY_TRANSFORM));
    } else {
      const volumes = new Set(node.keys?.volumes.values() ?? []);
      if (volumes.size > 1) {
        const sorted = [...node.keys!.volumes].sort((a, b) => a[0] - b[0]);
        for (const [frame, volume] of sorted) {
          if (frames.has(volume)) continue;
          const name = `${node.name} frame ${frame}`;
          const mesh = meshes.of(volume, name, pivot);
          const shown = volume === node.volume ? 1 : 0;
          const child: GltfNode = {
            name,
            scale: [shown, shown, shown],
            children: [],
            ...(mesh === null ? {} : { mesh }),
          };
          frames.set(volume, child);
          out.children.push(child);
        }
      } else {
        const mesh = meshes.of(node.volume, node.name, pivot);
        if (mesh !== null) out.mesh = mesh;
      }
    }
    placed.push({ node, out, parent, base, frames });
    return out;
  };

  const tops = options.model
    ? objects.map((node) => ({ node, base: IDENTITY_TRANSFORM }))
    : options.alone
      ? topNodes(doc, objects, keep)
      : rootNodes(doc, keep);
  const nodes = tops.map(({ node, base }) => build(node, options.origin, base));
  if (options.model)
    for (const n of nodes)
      Object.assign(n, { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  return { meshes: meshes.parts, nodes, animations: animationsOf(doc, placed, options) };
}

type Top = { node: SceneNode; base: Transform };

const rootNodes = (doc: VoxelDocument, keep: ReadonlySet<SceneNode>): Top[] =>
  doc.scene.root.children
    .filter((n) => keep.has(n))
    .map((node) => ({ node, base: doc.scene.root.transform }));

/** Each object under the topmost group that moves, or by itself. */
function topNodes(
  doc: VoxelDocument,
  objects: readonly VoxelObject[],
  keep: ReadonlySet<SceneNode>,
): Top[] {
  const moving = new Set(animatedNodes(doc).filter((n) => (n.keys?.transforms.size ?? 0) > 1));
  const tops = new Set<SceneNode>();
  for (const o of objects) {
    let top: SceneNode = o;
    for (let n: GroupNode | null = o.parent; n && keep.has(n); n = n.parent)
      if (moving.has(n)) top = n;
    tops.add(top);
  }
  return [...tops].map((node) => {
    let base = IDENTITY_TRANSFORM;
    for (let n: GroupNode | null = node.parent; n; n = n.parent)
      base = composeTransform(n.transform, base);
    return { node, base };
  });
}

/** Points of an eased glide written per piece between two keys: glTF only knows even speed. */
const EASE_POINTS = 8;

function animationsOf(
  doc: VoxelDocument,
  placed: readonly Placed[],
  options: GltfOptions,
): GltfScene['animations'] {
  const a = doc.animation;
  const clips: readonly Clip[] =
    a.clips.length > 0
      ? a.clips
      : [{ name: 'Animation', start: a.start, end: a.end, loop: a.loop }];
  return clips
    .map((clip) => ({
      name: clip.name,
      channels: placed.flatMap((p) => [
        ...(options.model ? [] : moves(doc, p, clip, options.scale)),
        ...models(doc, p, clip),
      ]),
    }))
    .filter((x) => x.channels.length > 0);
}

/** The frames of a clip where something changes: its ends and the keys in between. */
function moments(keys: Iterable<number>, clip: Clip, smooth: boolean): number[] {
  // A held frame lasts to the start of the next one; a glide ends on the last frame.
  const end = Math.max(clip.start + (smooth ? 0 : 1), clip.end + (smooth ? 0 : 1));
  const inside = [...keys].filter((f) => f > clip.start && f <= clip.end && f < end);
  return [...new Set([clip.start, ...inside, end])].sort((x, y) => x - y);
}

function moves(doc: VoxelDocument, p: Placed, clip: Clip, scale: number): GltfChannel[] {
  const keys = p.node.keys?.transforms;
  if (!keys || keys.size < 2) return [];
  const motion = doc.animation;
  const pivot = pivotOf(p.node);
  let frames = moments(keys.keys(), clip, motion.smooth);
  if (motion.smooth && motion.ease)
    frames = frames.flatMap((f, i) => {
      const next = frames[i + 1];
      if (next === undefined) return [f];
      const n = Math.max(EASE_POINTS, next - f);
      return Array.from({ length: n }, (_, k) => f + ((next - f) * k) / n);
    });
  const times = frames.map((f) => tidy((f - clip.start) / motion.fps));
  const at = frames.map((f) =>
    placement(
      composeTransform(p.base, placementAt(keys, f, motion, pivot)!),
      pivot,
      p.parent,
      scale,
    ),
  );
  // The short way round: the same turn has two quaternions, take the one next to the last.
  for (let i = 1; i < at.length; i++) {
    const [q, r] = [at[i - 1]!.rotation, at[i]!.rotation];
    if (q.reduce((s, v, k) => s + v * r[k]!, 0) < 0) at[i]!.rotation = r.map((v) => -v || 0);
  }
  const mirrors = new Set(at.map((v) => v.scale[0]));
  // Between a mirrored placement and a plain one there is no way but a jump.
  const step = !motion.smooth || mirrors.size > 1;
  const channel = (path: GltfChannel['path'], hold: boolean): GltfChannel => ({
    node: p.out,
    path,
    times,
    values: at.flatMap((v) => v[path]),
    step: hold,
  });
  return [
    channel('translation', !motion.smooth),
    channel('rotation', step),
    ...(mirrors.size > 1 ? [channel('scale', true)] : []),
  ];
}

function models(doc: VoxelDocument, p: Placed, clip: Clip): GltfChannel[] {
  if (p.frames.size === 0 || p.node.kind !== 'object') return [];
  const keys = p.node.keys!.volumes;
  const frames = moments(keys.keys(), clip, doc.animation.smooth);
  const times = frames.map((f) => tidy((f - clip.start) / doc.animation.fps));
  const held = frames.map((f) => {
    const before = [...keys.keys()].filter((k) => k <= Math.min(f, clip.end));
    return keys.get(before.length > 0 ? Math.max(...before) : Math.min(...keys.keys()))!;
  });
  return [...p.frames].map(([volume, node]) => ({
    node,
    path: 'scale' as const,
    times,
    values: held.flatMap((v) => (v === volume ? [1, 1, 1] : [0, 0, 0])),
    step: true,
  }));
}
