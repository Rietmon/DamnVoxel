import type { VoxelDocument } from './document';
import type { Command } from './history';
import { keyAt } from './keys';
import { pivotOf } from './pivot';
import { placedVolume } from './resample';
import type { AnimationKeys, SceneNode, Transform, VoxelObject } from './scene';
import {
  composeTransform,
  isOnGrid,
  mixTransform,
  nearestOnGrid,
  placeIn,
  sameTransform,
  settleTransform,
} from './transform';
import { VoxelVolume } from './volume';

export { keyAt } from './keys';

/**
 * Frame animation. As in MagicaVoxel a node can have keys — placements and, for objects, voxel
 * models — at frames; a frame shows, for each node, the latest key at or before it (the earliest
 * one before the first key). With `smooth` placements glide between keys: the node's pivot goes
 * straight and its turn the short way round. Editing voxels on a frame edits the model of the key
 * shown there; moving or turning an animated node updates its key at the current frame.
 */

/** A named stretch of the timeline: one animation of the file (walk, jump, idle). */
export interface Clip {
  readonly name: string;
  /** First and last frame, inclusive. */
  readonly start: number;
  readonly end: number;
  readonly loop: boolean;
}

export interface AnimationSettings {
  /** The frame shown and edited. */
  frame: number;
  /** Playback range, inclusive. */
  start: number;
  end: number;
  fps: number;
  loop: boolean;
  /**
   * Placements glide between keys instead of holding. MagicaVoxel holds, so «bake» writes the
   * glide out as a key per frame.
   */
  smooth: boolean;
  /** A glide starts and stops softly at every key instead of going at an even speed. */
  ease: boolean;
  /** The animations of the file; none: the whole range is one. */
  clips: readonly Clip[];
  /** The clip the range follows, or −1. */
  clip: number;
}

export const DEFAULT_ANIMATION: AnimationSettings = {
  frame: 0,
  start: 0,
  end: 23,
  fps: 8,
  loop: true,
  smooth: false,
  ease: false,
  clips: [],
  clip: -1,
};

/** How placements go between keys. */
export type Motion = Pick<AnimationSettings, 'smooth' | 'ease'>;

/** Slow at both ends. */
const softly = (k: number) => k * k * (3 - 2 * k);

/**
 * The placement at a frame (a fraction of one while playing): the key in force, or with `smooth`
 * a glide between two keys about `pivot`. A glide without a turn keeps to whole voxels on whole
 * frames, where it is edited.
 */
export function placementAt(
  keys: ReadonlyMap<number, Transform>,
  frame: number,
  motion: Motion | boolean,
  pivot: readonly [number, number, number] = [0, 0, 0],
): Transform | undefined {
  const held = keyAt(keys, frame);
  const smooth = typeof motion === 'boolean' ? motion : motion.smooth;
  if (!smooth || !held || keys.has(frame)) return held;
  let prev: number | null = null;
  let next: number | null = null;
  for (const f of keys.keys()) {
    if (f < frame && (prev === null || f > prev)) prev = f;
    if (f > frame && (next === null || f < next)) next = f;
  }
  if (prev === null || next === null) return held;
  const even = (frame - prev) / (next - prev);
  const k = typeof motion !== 'boolean' && motion.ease ? softly(even) : even;
  const t = mixTransform(keys.get(prev)!, keys.get(next)!, k, pivot);
  if (t.turn || !Number.isInteger(frame)) return t;
  return { ...t, x: Math.round(t.x), y: Math.round(t.y), z: Math.round(t.z) };
}

/** Every key frame of a node, sorted. */
export function keyFrames(node: SceneNode): number[] {
  const k = node.keys;
  if (!k) return [];
  return [...new Set([...k.transforms.keys(), ...k.volumes.keys()])].sort((a, b) => a - b);
}

/** Every node with keys, depth first. */
export function animatedNodes(doc: VoxelDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    if (n.keys && (n.keys.transforms.size > 0 || n.keys.volumes.size > 0)) out.push(n);
    if (n.kind === 'group') for (const c of n.children) visit(c);
  };
  visit(doc.scene.root);
  return out;
}

/**
 * Shows a frame: every animated node takes its key placement and model there. Playback passes the
 * moment between frames as `at`, so glides move at the speed of the screen, not of the frames.
 */
export function showFrame(doc: VoxelDocument, frame: number, at = frame): void {
  const between = at !== frame && doc.animation.frame === frame;
  doc.animation.frame = frame;
  for (const node of animatedNodes(doc)) {
    const k = node.keys!;
    const t = placementAt(k.transforms, at, doc.animation, pivotOf(node));
    if (t) node.transform = t;
    if (node.kind === 'object') {
      const v = keyAt(k.volumes, frame);
      if (v) (node as { volume: VoxelVolume }).volume = v;
    }
  }
  // Between frames only the picture changes: panels do not rebuild sixty times a second.
  if (!between) doc.notify('scene');
}

/**
 * How many frames one round of the range takes. Models and held placements show every frame for
 * its whole time; a glide arrives at the last frame and starts over from there.
 */
export function roundLength(a: AnimationSettings): number {
  return Math.max(1, a.end - a.start + (a.smooth ? 0 : 1));
}

/** Voxels of their own: a copy to edit on its own. */
export function cloneVolume(v: VoxelVolume): VoxelVolume {
  const out = new VoxelVolume();
  for (const [key, chunk] of v.chunks()) out.putChunk(key, chunk.clone());
  out.takeMeshDirty();
  return out;
}

export type KeyKind = 'model' | 'place';

/** One key on the timeline. */
export interface KeyRef {
  readonly node: SceneNode;
  readonly kind: KeyKind;
  readonly frame: number;
}

const copyKeys = (k: AnimationKeys | undefined): AnimationKeys => ({
  transforms: new Map(k?.transforms ?? []),
  volumes: new Map(k?.volumes ?? []),
});

const refsOf = (refs: readonly KeyRef[]) => {
  const byNode = new Map<SceneNode, KeyRef[]>();
  for (const r of refs) byNode.set(r.node, [...(byNode.get(r.node) ?? []), r]);
  return byNode;
};

interface KeysChange {
  node: SceneNode;
  after: AnimationKeys;
  /** The pivot the node has from now on: fixed with its first placement key. */
  pivot?: readonly [number, number, number];
}

/** New keys for some nodes as one step. */
export class KeysCommand implements Command {
  readonly bytes: number;
  private readonly before: {
    keys: AnimationKeys | null;
    pivot: SceneNode['pivot'];
    transform: Transform;
    volume: VoxelVolume | null;
  }[];

  constructor(
    readonly label: string,
    private readonly changes: readonly KeysChange[],
    bytes = 0,
  ) {
    this.before = changes.map(({ node }) => ({
      keys: node.keys ? copyKeys(node.keys) : null,
      pivot: node.pivot,
      transform: node.transform,
      volume: node.kind === 'object' ? node.volume : null,
    }));
    this.bytes = 256 + bytes + changes.reduce((s, c) => s + c.after.transforms.size * 64, 0);
  }

  get empty(): boolean {
    return this.changes.length === 0;
  }

  apply(doc: VoxelDocument): void {
    for (const { node, after, pivot } of this.changes) {
      node.keys = copyKeys(after);
      if (pivot) node.pivot = pivot;
    }
    showFrame(doc, doc.animation.frame);
  }

  revert(doc: VoxelDocument): void {
    this.changes.forEach(({ node }, i) => {
      const b = this.before[i]!;
      if (b.keys) node.keys = copyKeys(b.keys);
      else delete node.keys;
      if (b.pivot) node.pivot = b.pivot;
      else delete node.pivot;
      // Without keys nothing else says where the node was and what it held.
      if (!b.keys?.transforms.size) node.transform = b.transform;
      if (b.volume && !b.keys?.volumes.size) (node as { volume: VoxelVolume }).volume = b.volume;
    });
    showFrame(doc, doc.animation.frame);
  }
}

/**
 * Adds or removes a key at a frame: a model key copies the voxels shown now, a placement key the
 * placement now. A node's first key also keeps what it was at the start of the range, so the
 * frames before still show it, and the first placement key fixes the node's pivot, so drawing on
 * does not shift what it turns about.
 */
export class KeyCommand extends KeysCommand {
  constructor(node: SceneNode, frame: number, kind: KeyKind, add: boolean, start: number) {
    const { transforms, volumes } = copyKeys(node.keys);
    let pivot: readonly [number, number, number] | undefined;
    if (kind === 'place') {
      if (add) {
        if (transforms.size === 0 && frame !== start) transforms.set(start, node.transform);
        if (!node.pivot) pivot = pivotOf(node);
        // Caught between frames while playing, it goes on the grid like any placement.
        transforms.set(frame, settleTransform(node.transform, true));
      } else transforms.delete(frame);
    } else if (node.kind === 'object') {
      const object = node as VoxelObject;
      if (add) {
        if (volumes.size === 0 && frame !== start) volumes.set(start, object.volume);
        volumes.set(frame, cloneVolume(object.volume));
      } else volumes.delete(frame);
    }
    super(
      add ? (kind === 'model' ? 'Model frame' : 'Position key') : 'Delete key',
      [{ node, after: { transforms, volumes }, ...(pivot ? { pivot } : {}) }],
      kind === 'model' && add && node.kind === 'object' ? node.volume.voxelCount * 4 : 0,
    );
  }
}

/** Deletes keys; null when there are none. */
export function deleteKeys(refs: readonly KeyRef[]): KeysCommand | null {
  const changes: KeysChange[] = [];
  for (const [node, list] of refsOf(refs)) {
    const after = copyKeys(node.keys);
    let any = false;
    for (const r of list)
      any = (r.kind === 'model' ? after.volumes : after.transforms).delete(r.frame) || any;
    if (any) changes.push({ node, after });
  }
  return changes.length > 0 ? new KeysCommand('Delete keys', changes) : null;
}

/** How far keys can go: none before frame 0. */
export function clampShift(refs: readonly KeyRef[], by: number): number {
  const first = refs.reduce((m, r) => Math.min(m, r.frame), Infinity);
  return refs.length === 0 ? 0 : Math.max(-first, Math.round(by));
}

/**
 * Moves keys along the timeline, or with `copy` puts copies there and leaves the originals. A key
 * that lands on another one takes its place. Copied models are voxels of their own.
 */
export function shiftKeys(
  refs: readonly KeyRef[],
  by: number,
  copy = false,
): { command: KeysCommand; refs: KeyRef[] } | null {
  const shift = clampShift(refs, by);
  if (shift === 0) return null;
  const changes: KeysChange[] = [];
  const moved: KeyRef[] = [];
  let bytes = 0;
  for (const [node, list] of refsOf(refs)) {
    const old = node.keys;
    if (!old) continue;
    const after = copyKeys(old);
    const live = list.filter((r) =>
      (r.kind === 'model' ? old.volumes : old.transforms).has(r.frame),
    );
    if (!copy)
      for (const r of live) (r.kind === 'model' ? after.volumes : after.transforms).delete(r.frame);
    for (const r of live) {
      const to = r.frame + shift;
      if (r.kind === 'model') {
        const v = old.volumes.get(r.frame)!;
        if (copy) bytes += v.voxelCount * 4;
        after.volumes.set(to, copy ? cloneVolume(v) : v);
      } else after.transforms.set(to, old.transforms.get(r.frame)!);
      moved.push({ ...r, frame: to });
    }
    if (live.length > 0) changes.push({ node, after });
  }
  if (changes.length === 0) return null;
  return {
    command: new KeysCommand(copy ? 'Copy keys' : 'Move keys', changes, bytes),
    refs: moved,
  };
}

type SettingsPatch = Partial<Omit<AnimationSettings, 'frame'>>;

/** Changes the playback range, speed, looping or clips. The range of a chosen clip is the clip's. */
export class AnimationSettingsCommand implements Command {
  readonly bytes = 64;
  readonly label = 'Animation settings';
  private readonly before: AnimationSettings;
  private readonly after: SettingsPatch;

  constructor(doc: VoxelDocument, patch: SettingsPatch) {
    const a = doc.animation;
    this.before = { ...a };
    this.after = { ...patch };
    const clips = patch.clips ?? a.clips;
    const at = patch.clip ?? a.clip;
    const clip = clips[at];
    if (!clip) return;
    if (patch.clip !== undefined && patch.clips === undefined) {
      // Another clip: the range goes to it.
      Object.assign(this.after, { start: clip.start, end: clip.end, loop: clip.loop });
      return;
    }
    const next: Clip = {
      name: clip.name,
      start: patch.start ?? clip.start,
      end: patch.end ?? clip.end,
      loop: patch.loop ?? clip.loop,
    };
    this.after.clips = clips.map((c, i) => (i === at ? next : c));
  }

  apply(doc: VoxelDocument): void {
    Object.assign(doc.animation, this.after);
    doc.notify('scene');
  }

  revert(doc: VoxelDocument): void {
    const { frame } = doc.animation;
    Object.assign(doc.animation, this.before, { frame });
    doc.notify('scene');
  }

  merge(next: Command): boolean {
    if (!(next instanceof AnimationSettingsCommand)) return false;
    Object.assign(this.after, next.after);
    return true;
  }
}

/** A clip name no other clip has: “Clip 3”. */
export function newClipName(clips: readonly Clip[]): string {
  for (let i = clips.length + 1; ; i++)
    if (!clips.some((c) => c.name === `Clip ${i}`)) return `Clip ${i}`;
}

/** Makes the current range a clip and chooses it. */
export function addClip(doc: VoxelDocument, name = newClipName(doc.animation.clips)): void {
  const a = doc.animation;
  const clip: Clip = { name, start: a.start, end: a.end, loop: a.loop };
  doc.history.execute(
    new AnimationSettingsCommand(doc, { clips: [...a.clips, clip], clip: a.clips.length }),
  );
}

export function renameClip(doc: VoxelDocument, index: number, name: string): void {
  const clips = doc.animation.clips;
  if (!clips[index] || !name.trim() || clips[index].name === name) return;
  doc.history.execute(
    new AnimationSettingsCommand(doc, {
      clips: clips.map((c, i) => (i === index ? { ...c, name: name.trim() } : c)),
    }),
  );
}

export function removeClip(doc: VoxelDocument, index: number): void {
  const clips = doc.animation.clips;
  if (!clips[index]) return;
  doc.history.execute(
    new AnimationSettingsCommand(doc, { clips: clips.filter((_, i) => i !== index), clip: -1 }),
  );
}

/** A node's own placement at a frame. */
export function transformAtFrame(node: SceneNode, frame: number, motion: Motion): Transform {
  const t = node.keys && placementAt(node.keys.transforms, frame, motion, pivotOf(node));
  return t ?? node.transform;
}

/** Where a node stands in the world at a frame, its groups' animation included. */
export function worldAtFrame(node: SceneNode, frame: number, motion: Motion): Transform {
  let t = transformAtFrame(node, frame, motion);
  for (let p = node.parent; p; p = p.parent)
    t = composeTransform(transformAtFrame(p, frame, motion), t);
  return t;
}

/**
 * Writes glides out as keys, the way MagicaVoxel can play them: every animated node with two
 * placement keys or more gets a key on every frame between its first and last. Free turns become
 * voxels: each object under one gets a model per frame, resampled on the grid. One step.
 */
export class BakeCommand extends KeysCommand {
  constructor(doc: VoxelDocument) {
    const changes: KeysChange[] = [];
    const nodes = animatedNodes(doc);
    const motion: Motion = { smooth: true, ease: doc.animation.ease };
    const framesOf = (node: SceneNode) => {
      const f = [...(node.keys?.transforms.keys() ?? [])];
      return f.length > 1 ? { first: Math.min(...f), last: Math.max(...f) } : null;
    };
    /** Placements on the grid, frame by frame. */
    const plain = new Map<SceneNode, Map<number, Transform>>();
    for (const node of nodes) {
      const span = framesOf(node);
      if (!span) continue;
      const after = new Map<number, Transform>();
      const pivot = pivotOf(node);
      for (let f = span.first; f <= span.last; f++)
        after.set(f, nearestOnGrid(placementAt(node.keys!.transforms, f, motion, pivot)!, pivot));
      plain.set(node, after);
      changes.push({ node, after: { transforms: after, volumes: new Map(node.keys!.volumes) } });
    }
    const chainOf = (object: SceneNode) => {
      const chain: SceneNode[] = [];
      for (let n: SceneNode | null = object; n; n = n.parent) chain.push(n);
      return chain;
    };
    // A still group with a turn above something that moves has to give its turn up as well.
    for (const object of doc.scene.objects()) {
      const chain = chainOf(object);
      if (!chain.some((n) => framesOf(n))) continue;
      for (const n of chain) {
        if (n === object || plain.has(n) || (!n.transform.turn && !n.keys?.transforms.size))
          continue;
        const transforms = new Map([[0, nearestOnGrid(n.transform, pivotOf(n))]]);
        plain.set(n, transforms);
        changes.push({ node: n, after: { transforms, volumes: new Map() } });
      }
    }
    let bytes = 0;
    for (const object of doc.scene.objects()) {
      const chain = chainOf(object);
      if (!chain.some((n) => plain.has(n))) continue;
      const spans = chain.map(framesOf).filter((s) => s !== null);
      const first = spans.length ? Math.min(...spans.map((s) => s.first)) : 0;
      const last = spans.length ? Math.max(...spans.map((s) => s.last)) : 0;
      const worlds: Transform[] = [];
      for (let f = first; f <= last; f++) worlds.push(worldAtFrame(object, f, motion));
      if (worlds.every(isOnGrid)) continue;
      const pivot = pivotOf(object);
      const volumes = new Map<number, VoxelVolume>();
      const transforms = new Map<number, Transform>();
      const models = object.keys?.volumes;
      let prev: { world: Transform; source: VoxelVolume; made: VoxelVolume } | null = null;
      worlds.forEach((world, i) => {
        const f = first + i;
        // The groups above as they will be: on the grid.
        let parent: Transform = { x: 0, y: 0, z: 0, orientation: 0 };
        for (const n of chain.slice(1)) {
          const keys = plain.get(n);
          parent = composeTransform(keys ? keyAt(keys, f)! : n.transform, parent);
        }
        const at = nearestOnGrid(world, pivot);
        transforms.set(f, placeIn(parent, at));
        const source = (models?.size ? keyAt(models, f) : null) ?? object.volume;
        if (prev && prev.source === source && sameTransform(prev.world, world)) {
          volumes.set(f, prev.made);
          return;
        }
        const made = isOnGrid(world) ? source : placedVolume(source, world, at);
        if (made !== source) bytes += made.voxelCount * 4;
        volumes.set(f, made);
        prev = { world, source, made };
      });
      const known = changes.findIndex((c) => c.node === object);
      const change = { node: object, after: { transforms, volumes } };
      if (known >= 0) changes[known] = change;
      else changes.push(change);
    }
    super('Bake motion into frames', changes, bytes);
  }
}
