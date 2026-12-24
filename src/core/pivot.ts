import type { VoxelDocument } from './document';
import type { Command } from './history';
import { keyAt } from './keys';
import type { SceneNode } from './scene';
import { worldTransform } from './scene';
import { localToWorld } from './transform';

/**
 * Pivots: the point of its own space a node turns about, between animation keys too, and where
 * its node stands in an exported file. Moving a pivot changes nothing in the scene.
 */
export type Point = readonly [number, number, number];

/**
 * A node's pivot. An object without one of its own turns about the middle of its voxels, on a
 * voxel corner as MagicaVoxel centres models; a group about its own zero.
 */
export function pivotOf(node: SceneNode): Point {
  if (node.pivot) return node.pivot;
  if (node.kind === 'group') return [0, 0, 0];
  // Every frame of an animation shares the middle of the first model.
  const volume = (node.keys && keyAt(node.keys.volumes, 0)) ?? node.volume;
  const b = volume.getBounds();
  if (!b) return [0, 0, 0];
  return [
    b.minX + Math.floor((b.maxX - b.minX + 1) / 2),
    b.minY + Math.floor((b.maxY - b.minY + 1) / 2),
    b.minZ + Math.ceil((b.maxZ - b.minZ + 1) / 2),
  ];
}

/** Where a node's pivot is in the world. */
export function worldPivot(node: SceneNode): [number, number, number] {
  const p = pivotOf(node);
  return localToWorld(worldTransform(node), p[0], p[1], p[2]);
}

/** Moves a node's pivot (null: back to the middle of its voxels). */
export class SetPivotCommand implements Command {
  readonly label = 'Pivot';
  readonly bytes = 96;
  private readonly before: Point | undefined;

  constructor(
    private readonly node: SceneNode,
    private after: Point | null,
  ) {
    this.before = node.pivot;
  }

  apply(doc: VoxelDocument): void {
    setPivot(this.node, this.after ?? undefined);
    doc.notify('scene');
  }

  revert(doc: VoxelDocument): void {
    setPivot(this.node, this.before);
    doc.notify('scene');
  }

  merge(next: Command): boolean {
    if (!(next instanceof SetPivotCommand) || next.node !== this.node) return false;
    this.after = next.after;
    return true;
  }
}

function setPivot(node: SceneNode, pivot: Point | undefined): void {
  if (pivot) node.pivot = pivot;
  else delete node.pivot;
}
