import { animatedNodes, deleteKeys, type KeyRef, keyFrames, shiftKeys } from '../core/animation';
import type { VoxelDocument } from '../core/document';
import type { SceneNode } from '../core/scene';
import { writable } from './store';

/**
 * The keys picked on the timeline and what is done to them together: moved, copied, deleted.
 * Keys that are gone (undo, a deleted object) drop out by themselves.
 */

const has = (r: KeyRef) =>
  (r.kind === 'model' ? r.node.keys?.volumes : r.node.keys?.transforms)?.has(r.frame) ?? false;

export const sameKey = (a: KeyRef, b: KeyRef) =>
  a.node === b.node && a.kind === b.kind && a.frame === b.frame;

/** Every key of a node, or those on some frames. */
export function keysOf(node: SceneNode, from = 0, to = Infinity): KeyRef[] {
  return keyFrames(node)
    .filter((f) => f >= from && f <= to)
    .flatMap((frame) =>
      (['place', 'model'] as const).map((kind) => ({ node, kind, frame })).filter(has),
    );
}

export class KeySelection {
  readonly store = writable<readonly KeyRef[]>([]);

  constructor(private readonly doc: () => VoxelDocument) {}

  /** The picked keys that are still there. */
  get keys(): KeyRef[] {
    const nodes = new Set(animatedNodes(this.doc()));
    return this.store.get().filter((r) => nodes.has(r.node) && has(r));
  }

  includes(ref: KeyRef): boolean {
    return this.store.get().some((r) => sameKey(r, ref));
  }

  set(refs: readonly KeyRef[]): void {
    if (refs.length > 0 || this.store.get().length > 0) this.store.set([...refs]);
  }

  /** Adds keys, or takes them out when every one of them is picked already. */
  toggle(refs: readonly KeyRef[]): void {
    const now = this.keys;
    const rest = now.filter((r) => !refs.some((q) => sameKey(r, q)));
    this.set(rest.length + refs.length === now.length ? rest : [...rest, ...refs]);
  }

  selectAll(): void {
    this.set(animatedNodes(this.doc()).flatMap((n) => keysOf(n)));
  }

  /** Moves the picked keys (with `copy`: puts copies there); they stay picked where they land. */
  shift(by: number, copy = false): boolean {
    const moved = shiftKeys(this.keys, by, copy);
    if (!moved) return false;
    this.doc().history.execute(moved.command);
    this.set(moved.refs);
    return true;
  }

  /**
   * Copies the picked keys so that the first one lands on `frame`, or right after the last one
   * when that is where they are.
   */
  duplicateAt(frame: number): boolean {
    const frames = this.keys.map((r) => r.frame);
    if (frames.length === 0) return false;
    const first = Math.min(...frames);
    return this.shift(frame === first ? Math.max(...frames) - first + 1 : frame - first, true);
  }

  remove(): boolean {
    const command = deleteKeys(this.keys);
    if (!command) return false;
    this.doc().history.execute(command);
    this.set([]);
    return true;
  }
}
