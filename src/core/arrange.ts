import type { VoxelDocument } from './document';
import { type Point, pivotOf, SetPivotCommand } from './pivot';
import { isLocked, type SceneNode, type Transform, worldTransform } from './scene';
import { TransformCommand, topmost, worldBounds } from './scene-edit';
import { composeTransform, localToWorld, placeIn, worldToLocal } from './transform';
import type { Box } from './volume';

/**
 * Arranging objects: align to the edited object, put on the ground, place by numbers, and choose
 * the pivot a node turns about.
 */

export type AlignEdge = 'min' | 'center' | 'max';

const low = (b: Box, a: number) => (a === 0 ? b.minX : a === 1 ? b.minY : b.minZ);
const high = (b: Box, a: number) => (a === 0 ? b.maxX : a === 1 ? b.maxY : b.maxZ);

/** The coordinate of a box's side or middle along an axis, on cell edges. */
function edgeOf(b: Box, axis: number, edge: AlignEdge): number {
  if (edge === 'min') return low(b, axis);
  if (edge === 'max') return high(b, axis) + 1;
  return Math.floor((low(b, axis) + high(b, axis) + 1) / 2);
}

/**
 * Moves nodes by world offsets as one step (nodes inside a moved group and locked ones stay).
 * Returns false when nothing moved.
 */
function moveBy(
  doc: VoxelDocument,
  label: string,
  moves: readonly { node: SceneNode; d: [number, number, number] }[],
): boolean {
  const items = moves.filter(({ node, d }) => node.parent && !isLocked(node) && d.some((v) => v));
  if (items.length === 0) return false;
  const nodes = items.map((m) => m.node);
  const before = nodes.map((n) => n.transform);
  const after = items.map(({ node, d }): Transform => {
    const by: Transform = { x: d[0], y: d[1], z: d[2], orientation: 0 };
    return placeIn(worldTransform(node.parent!), composeTransform(by, worldTransform(node)));
  });
  doc.history.execute(new TransformCommand(label, nodes, before, after));
  return true;
}

const along = (axis: number, d: number): [number, number, number] => [
  axis === 0 ? d : 0,
  axis === 1 ? d : 0,
  axis === 2 ? d : 0,
];

/** Lines nodes up with `target` along an axis: their low sides, middles or high sides. */
export function alignNodes(
  doc: VoxelDocument,
  target: SceneNode,
  nodes: readonly SceneNode[],
  axis: number,
  edge: AlignEdge,
): boolean {
  const goal = worldBounds([target]);
  if (!goal) return false;
  const want = edgeOf(goal, axis, edge);
  return moveBy(
    doc,
    'Align',
    topmost(nodes)
      .filter((n) => n !== target)
      .map((node) => {
        const b = worldBounds([node]);
        return { node, d: along(axis, b ? want - edgeOf(b, axis, edge) : 0) };
      }),
  );
}

/** Every node stands on the ground: its lowest voxel at height 0. */
export function dropToGround(doc: VoxelDocument, nodes: readonly SceneNode[]): boolean {
  return moveBy(
    doc,
    'Put on the ground',
    topmost(nodes).map((node) => {
      const b = worldBounds([node]);
      return { node, d: along(1, b ? -b.minY : 0) };
    }),
  );
}

/** Places a node so its world box starts at `at` along an axis (merges while dragging). */
export function placeNode(
  doc: VoxelDocument,
  node: SceneNode,
  axis: number,
  at: number,
  merge = false,
): void {
  const b = worldBounds([node]);
  if (!b || !node.parent || isLocked(node)) return;
  const d = at - low(b, axis);
  if (d === 0) return;
  const by: Transform = { ...{ x: 0, y: 0, z: 0 }, ...vec(along(axis, d)), orientation: 0 };
  const after = placeIn(worldTransform(node.parent), composeTransform(by, worldTransform(node)));
  doc.history.execute(new TransformCommand('Position', [node], [node.transform], [after]), {
    merge,
  });
}

const vec = (d: [number, number, number]) => ({ x: d[0], y: d[1], z: d[2] });

export type PivotPlace = 'bottom' | 'center' | 'selection';

/** The world point halfway between two corners of a box, or the middle of its underside. */
function boxPoint(b: Box, bottom: boolean): [number, number, number] {
  return [
    (b.minX + b.maxX + 1) / 2,
    bottom ? b.minY : (b.minY + b.maxY + 1) / 2,
    (b.minZ + b.maxZ + 1) / 2,
  ];
}

/**
 * A node's pivot at the bottom middle or the middle of its voxels, or in the middle of its
 * selected voxels (a joint is easiest to point at that way). In the node's own space, on half
 * voxels; null when there is nothing to take it from.
 */
export function pivotPlace(node: SceneNode, place: PivotPlace): Point | null {
  if (node.kind === 'object') {
    const b = place === 'selection' ? node.selection.getBounds() : node.volume.getBounds();
    return b && boxPoint(b, place === 'bottom');
  }
  const b = place === 'selection' ? null : worldBounds([node]);
  if (!b) return null;
  const p = worldToLocal(worldTransform(node), ...boxPoint(b, place === 'bottom'));
  return p.map((v) => Math.round(v * 2) / 2 || 0) as [number, number, number];
}

/** Puts a node's pivot at a world point, on half voxels of the node. */
export function placePivot(
  doc: VoxelDocument,
  node: SceneNode,
  axis: number,
  at: number,
  merge = false,
): void {
  const t = worldTransform(node);
  const world = localToWorld(t, ...pivotOf(node));
  world[axis] = at;
  const p = worldToLocal(t, ...world).map((v) => Math.round(v * 2) / 2 || 0);
  doc.history.execute(new SetPivotCommand(node, p as [number, number, number]), { merge });
}
