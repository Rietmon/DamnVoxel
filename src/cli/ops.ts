import { type BooleanOp, booleanObjects, forEachVoxel } from '../core/boolean';
import { fromHex } from '../core/color';
import type { VoxelDocument } from '../core/document';
import { floodVoxels, hollowVoxels } from '../core/fill';
import { mirrorCenterOf, mirrorCoord } from '../core/mirror';
import { quarterTurn, reflection } from '../core/orientation';
import { PaletteEntriesCommand } from '../core/palette-edit';
import { SetPivotCommand } from '../core/pivot';
import { forEachPlacedVoxel } from '../core/resample';
import {
  type GroupNode,
  IDENTITY_TRANSFORM,
  type SceneNode,
  type Transform,
  type VoxelObject,
  worldTransform,
} from '../core/scene';
import {
  bakeTurns,
  duplicateNodes,
  groupNodes,
  InsertNodeCommand,
  NodePropertyCommand,
  orientNodes,
  removeNodes,
  TransformCommand,
  turnCentre,
  turnNodes,
  worldBounds,
} from '../core/scene-edit';
import {
  type CellBox,
  ellipsoidCells,
  lineCells,
  type ShapeKind,
  shapeCells,
} from '../core/tools/shapes';
import { cellToLocal, cellToWorld, isOnGrid, worldToLocal } from '../core/transform';
import { axisTurn } from '../core/turn';
import { VoxelVolume } from '../core/volume';
import { VoxelTransaction } from '../core/voxel-edit';
import {
  buildProgram,
  CliError,
  colorName,
  findGroup,
  findNode,
  findObject,
  resolveColor,
  soleEmptyObject,
} from './model';

/**
 * Operations of `vox apply` (docs/cli.md): a JSON list of steps, each `{ "op": name, ... }`.
 * Every step is one command in the document's history, so the steps are exactly what the
 * editor itself could have done. Coordinates are whole world cells, Y up, for voxel steps too:
 * an object's own cells shift when a file is saved (a .vox model is stored from its corner), the
 * world does not. Scene steps ("move") place a node in its parent.
 */

export type Vec3 = [number, number, number];

type Op = Record<string, unknown> & { op: string };

/** How a voxel step writes: set overwrites, add fills only empty cells, paint recolours voxels. */
type WriteMode = 'set' | 'add' | 'erase' | 'paint';

export interface ApplyState {
  /** The object voxel steps go to when they name none: the last one created or used. */
  current: VoxelObject | null;
  /** Reads a program file named by a `program` step. */
  readText?: (path: string) => string;
}

const AXES = { x: 0, y: 1, z: 2 } as const;

function field<T>(op: Op, name: string, check: (v: unknown) => v is T, what: string): T {
  const v = op[name];
  if (!check(v)) throw new CliError(`“${name}” must be ${what}, got ${JSON.stringify(v)}`);
  return v;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isVec = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((c) => Number.isInteger(c));

const isPoint = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(isNum);

const vec = (op: Op, name: string): Vec3 => field(op, name, isVec, 'three whole numbers [x, y, z]');
const optVec = (op: Op, name: string): Vec3 | undefined =>
  op[name] === undefined ? undefined : vec(op, name);
const int = (op: Op, name: string, fallback?: number): number =>
  op[name] === undefined && fallback !== undefined
    ? fallback
    : field(op, name, isInt, 'a whole number');
const num = (op: Op, name: string, fallback?: number): number =>
  op[name] === undefined && fallback !== undefined ? fallback : field(op, name, isNum, 'a number');
const str = (op: Op, name: string, fallback?: string): string =>
  op[name] === undefined && fallback !== undefined ? fallback : field(op, name, isStr, 'text');

function axis(op: Op, name = 'axis', fallback = 'y'): number {
  const a = str(op, name, fallback).toLowerCase();
  if (!(a in AXES)) throw new CliError(`“${name}” must be "x", "y" or "z", got "${a}"`);
  return AXES[a as keyof typeof AXES];
}

function writeMode(op: Op, fallback: WriteMode): WriteMode {
  const m = str(op, 'mode', fallback);
  if (!['set', 'add', 'erase', 'paint'].includes(m))
    throw new CliError(`“mode” must be set, add, erase or paint, got "${m}"`);
  return m as WriteMode;
}

/** The box between two corners, inclusive, in either order. */
function cellBox(a: Vec3, b: Vec3): CellBox {
  return {
    min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  };
}

function checkSize(box: CellBox): void {
  const n = [0, 1, 2].reduce((p, k) => p * (box.max[k]! - box.min[k]! + 1), 1);
  if (n > 64_000_000) throw new CliError(`The box holds ${n} cells; at most 64 million at once`);
}

/** Capsule cells: centres within `radius` of the segment between the cells' centres. */
function capsuleCells(a: Vec3, b: Vec3, radius: number): number[] {
  const r = Math.ceil(radius);
  const box = cellBox(a, b);
  const out: number[] = [];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
  const lim = (radius + 0.25) ** 2;
  for (let z = box.min[2] - r; z <= box.max[2] + r; z++)
    for (let y = box.min[1] - r; y <= box.max[1] + r; y++)
      for (let x = box.min[0] - r; x <= box.max[0] + r; x++) {
        const p = [x - a[0], y - a[1], z - a[2]];
        const t = len2
          ? Math.max(0, Math.min(1, (p[0]! * d[0]! + p[1]! * d[1]! + p[2]! * d[2]!) / len2))
          : 0;
        const q = [p[0]! - t * d[0]!, p[1]! - t * d[1]!, p[2]! - t * d[2]!];
        if (q[0]! ** 2 + q[1]! ** 2 + q[2]! ** 2 <= lim) out.push(x, y, z);
      }
  return out;
}

/**
 * Cells across a round shape around a centre cell: a whole radius r gives 2r + 1 (the centre
 * cell in the middle), r + 0.5 gives 2r + 2 (the extra cell on the + side).
 */
function span(centre: number, r: number): [number, number] {
  const w = Math.floor(2 * r) + 1;
  const lo = centre - Math.floor((w - 1) / 2);
  return [lo, lo + w - 1];
}

const SHAPES: readonly Exclude<ShapeKind, 'line' | 'rect' | 'ellipse'>[] = [
  'box',
  'sphere',
  'cylinder',
  'cone',
  'pyramid',
  'torus',
  'stairs',
  'arch',
];

export interface ApplyReport {
  /** One line per step. */
  lines: string[];
  /** Objects whose voxels or place changed. */
  touched: Set<VoxelObject>;
}

/** Applies the steps in order; stops at the first bad one with its number in the message. */
export function applyOps(doc: VoxelDocument, ops: unknown, state: ApplyState): ApplyReport {
  const list = Array.isArray(ops) ? ops : [ops];
  const report: ApplyReport = { lines: [], touched: new Set() };
  list.forEach((raw, i) => {
    const name =
      raw && typeof raw === 'object' && typeof (raw as Op).op === 'string' ? (raw as Op).op : '?';
    try {
      if (name === '?') throw new CliError('every step needs "op"');
      const line = applyOp(doc, raw as Op, state, report);
      if (line) report.lines.push(line);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new CliError(`step ${i + 1} (${name}): ${msg}`);
    }
  });
  return report;
}

function target(doc: VoxelDocument, op: Op, state: ApplyState): VoxelObject {
  if (op.object !== undefined) {
    state.current = findObject(doc, op.object);
    return state.current;
  }
  if (state.current?.parent) return state.current;
  const objects = doc.scene.objects();
  if (objects.length === 1) return (state.current = objects[0]!);
  if (objects.length === 0) {
    // A step that draws into nothing makes the object to draw into.
    const o = doc.scene.createObject('Object 1');
    doc.history.execute(new InsertNodeCommand('Add object', o, doc.scene.root, 0));
    return (state.current = o);
  }
  throw new CliError(
    `the scene has ${objects.length} objects: say which with "object" (or "use" it first)`,
  );
}

/** The object or group a scene step works on; without a name the same object as for voxels. */
function nodeOf(doc: VoxelDocument, op: Op, state: ApplyState): SceneNode {
  return op.object !== undefined ? findNode(doc, op.object) : target(doc, op, state);
}

/** World cells as cells of an object placed at `t`. */
function localCells(t: Transform, cells: ArrayLike<number>): ArrayLike<number> {
  const out: number[] = [];
  if (isOnGrid(t)) {
    for (let i = 0; i + 2 < cells.length; i += 3)
      out.push(...cellToLocal(t, cells[i]!, cells[i + 1]!, cells[i + 2]!));
    return out;
  }
  // Off the grid cells do not map one to one: take every own cell whose middle is in a given one.
  const given = new VoxelVolume();
  for (let i = 0; i + 2 < cells.length; i += 3)
    given.set(cells[i]!, cells[i + 1]!, cells[i + 2]!, 1);
  forEachPlacedVoxel(given, IDENTITY_TRANSFORM, t, (x, y, z) => out.push(x, y, z));
  return out;
}

/**
 * Writes cells (flat x, y, z) into an object as one history step; returns how many changed.
 * The cells are world cells unless `local`: files move an object's own cells around (a .vox
 * model is stored from its corner), the world stays where it is between runs.
 */
function writeCells(
  doc: VoxelDocument,
  object: VoxelObject,
  cells: ArrayLike<number>,
  mode: WriteMode,
  color: number,
  label: string,
  local = false,
): number {
  const tx = new VoxelTransaction();
  const own = local ? cells : localCells(worldTransform(object), cells);
  let changed = 0;
  for (let i = 0; i + 2 < own.length; i += 3) {
    const [x, y, z] = [own[i]!, own[i + 1]!, own[i + 2]!];
    const cur = object.volume.get(x, y, z);
    const next =
      mode === 'set' ? color : mode === 'add' ? cur || color : mode === 'erase' ? 0 : cur && color;
    if (next !== cur) {
      tx.set(object, x, y, z, next);
      changed++;
    }
  }
  const cmd = tx.commit(label);
  if (cmd) doc.history.push(cmd);
  return changed;
}

function drawn(object: VoxelObject, changed: number, report: ApplyReport): string {
  if (changed > 0) report.touched.add(object);
  return `${changed} cells in “${object.name}”`;
}

function shapeOf(op: Op): { cells: number[]; label: string } {
  const kind = op.op;
  if (kind === 'line') {
    const a = vec(op, 'from');
    const b = vec(op, 'to');
    const radius = num(op, 'radius', 0);
    return { cells: radius > 0 ? capsuleCells(a, b, radius) : lineCells(a, b), label: 'Line' };
  }
  if (kind === 'sphere' && op.center !== undefined) {
    const c = vec(op, 'center');
    const r = num(op, 'radius');
    if (r < 0) throw new CliError('“radius” must not be negative');
    const box = cellBox(c.map((v) => span(v, r)[0]) as Vec3, c.map((v) => span(v, r)[1]) as Vec3);
    checkSize(box);
    return { cells: ellipsoidCells(box), label: 'Sphere' };
  }
  if (kind === 'cylinder' && op.base !== undefined) {
    const base = vec(op, 'base');
    const r = num(op, 'radius');
    const h = int(op, 'height');
    const a = axis(op);
    if (h === 0) return { cells: [], label: 'Cylinder' };
    const lo = [...base] as Vec3;
    const hi = [...base] as Vec3;
    for (let k = 0; k < 3; k++) {
      if (k === a) hi[k] = base[k] + h - Math.sign(h);
      else [lo[k], hi[k]] = span(base[k], r);
    }
    const box = cellBox(lo, hi);
    checkSize(box);
    return { cells: shapeCells('cylinder', box, a), label: 'Cylinder' };
  }
  const shape = kind === 'shape' ? str(op, 'shape') : kind;
  if (!(SHAPES as readonly string[]).includes(shape))
    throw new CliError(`unknown shape "${shape}"; one of ${SHAPES.join(', ')}`);
  const box = cellBox(vec(op, 'from'), vec(op, 'to'));
  checkSize(box);
  const a = axis(op);
  const frame = {
    axis: a,
    baseAtMin: op.down !== true,
    ...(op.rise !== undefined
      ? { rise: { axis: axis(op, 'rise'), sign: (op.back === true ? -1 : 1) as 1 | -1 } }
      : {}),
  };
  const cells = shapeCells(shape as Exclude<ShapeKind, 'line'>, box, a, frame);
  return { cells, label: shape[0]!.toUpperCase() + shape.slice(1) };
}

function applyOp(doc: VoxelDocument, op: Op, state: ApplyState, report: ApplyReport): string {
  switch (op.op) {
    case 'object': {
      const parent: GroupNode = findGroup(doc, op.parent);
      const o = doc.scene.createObject(str(op, 'name', `Object ${doc.scene.objects().length + 1}`));
      const at = optVec(op, 'at');
      if (at) o.transform = { x: at[0], y: at[1], z: at[2], orientation: 0 };
      const placeholder = soleEmptyObject(doc);
      doc.history.execute(new InsertNodeCommand('Add object', o, parent, parent.children.length));
      if (placeholder && placeholder.name === 'Object 1' && o.name !== 'Object 1')
        removeNodes(doc, [placeholder]);
      state.current = o;
      return `object “${o.name}” #${o.id}`;
    }
    case 'use': {
      const o = findObject(doc, op.object);
      state.current = o;
      return `using “${o.name}” #${o.id}`;
    }
    case 'voxel': {
      const o = target(doc, op, state);
      const at = vec(op, 'at');
      const mode = writeMode(op, 'set');
      const c = mode === 'erase' ? 0 : resolveColor(doc, op.color);
      return drawn(o, writeCells(doc, o, at, mode, c, 'Voxel'), report);
    }
    case 'voxels': {
      const o = target(doc, op, state);
      const cells = op.cells;
      if (!Array.isArray(cells)) throw new CliError('“cells” must be a list of [x, y, z, colour?]');
      const mode = writeMode(op, 'set');
      const fallback = op.color === undefined ? null : resolveColor(doc, op.color);
      const byColor = new Map<number, number[]>();
      for (const cell of cells) {
        if (!Array.isArray(cell) || cell.length < 3 || !cell.slice(0, 3).every(Number.isInteger))
          throw new CliError(`bad cell ${JSON.stringify(cell)}: [x, y, z] or [x, y, z, colour]`);
        const c =
          mode === 'erase'
            ? 0
            : cell[3] !== undefined
              ? resolveColor(doc, cell[3])
              : (fallback ?? resolveColor(doc, undefined));
        let list = byColor.get(c);
        if (!list) byColor.set(c, (list = []));
        list.push(cell[0], cell[1], cell[2]);
      }
      // One step for the whole list.
      const tx = new VoxelTransaction();
      const t = worldTransform(o);
      let changed = 0;
      for (const [c, given] of byColor) {
        const list = localCells(t, given);
        for (let i = 0; i < list.length; i += 3) {
          const [x, y, z] = [list[i]!, list[i + 1]!, list[i + 2]!];
          const cur = o.volume.get(x, y, z);
          const next =
            mode === 'set' ? c : mode === 'add' ? cur || c : mode === 'erase' ? 0 : cur && c;
          if (next !== cur) {
            tx.set(o, x, y, z, next);
            changed++;
          }
        }
      }
      const cmd = tx.commit('Voxels');
      if (cmd) doc.history.push(cmd);
      return drawn(o, changed, report);
    }
    case 'box':
    case 'sphere':
    case 'cylinder':
    case 'cone':
    case 'pyramid':
    case 'torus':
    case 'stairs':
    case 'arch':
    case 'line':
    case 'shape': {
      const o = target(doc, op, state);
      const mode = writeMode(op, 'set');
      const c = mode === 'erase' ? 0 : resolveColor(doc, op.color);
      const { cells, label } = shapeOf(op);
      return drawn(o, writeCells(doc, o, cells, mode, c, label), report);
    }
    case 'erase': {
      const o = target(doc, op, state);
      if (op.at !== undefined)
        return drawn(o, writeCells(doc, o, vec(op, 'at'), 'erase', 0, 'Erase'), report);
      const box = cellBox(vec(op, 'from'), vec(op, 'to'));
      checkSize(box);
      return drawn(o, writeCells(doc, o, shapeCells('box', box, 1), 'erase', 0, 'Erase'), report);
    }
    case 'fill': {
      const o = target(doc, op, state);
      const start = cellToLocal(worldTransform(o), ...vec(op, 'at'));
      if (!o.volume.get(...start)) throw new CliError('there is no voxel at "at" to fill from');
      const cells = floodVoxels(o.volume, start, { anyColor: op.any === true });
      if (!cells) throw new CliError('the region is too large');
      const c = resolveColor(doc, op.color);
      return drawn(o, writeCells(doc, o, cells, 'paint', c, 'Fill', true), report);
    }
    case 'replace': {
      const from = resolveColor(doc, op.from);
      const to = resolveColor(doc, op.to);
      const objects = op.all === true ? doc.scene.objects() : [target(doc, op, state)];
      let changed = 0;
      const tx = new VoxelTransaction();
      for (const o of objects) {
        const cells: number[] = [];
        eachVoxel(o, (x, y, z, c) => {
          if (c === from) cells.push(x, y, z);
        });
        for (let i = 0; i < cells.length; i += 3)
          tx.set(o, cells[i]!, cells[i + 1]!, cells[i + 2]!, to);
        if (cells.length) report.touched.add(o);
        changed += cells.length / 3;
      }
      const cmd = tx.commit('Replace colour');
      if (cmd) doc.history.push(cmd);
      return `${changed} voxels ${colorName(doc, from)} → ${colorName(doc, to)}`;
    }
    case 'clear': {
      const o = target(doc, op, state);
      const cells: number[] = [];
      eachVoxel(o, (x, y, z) => cells.push(x, y, z));
      return drawn(o, writeCells(doc, o, cells, 'erase', 0, 'Clear', true), report);
    }
    case 'hollow': {
      const o = target(doc, op, state);
      const box = o.volume.getBounds();
      if (!box) return `“${o.name}” is empty`;
      const cells = hollowVoxels(o.volume, box, int(op, 'wall', 1));
      if (!cells) throw new CliError('the object is too large to hollow');
      return drawn(o, writeCells(doc, o, cells, 'erase', 0, 'Hollow out', true), report);
    }
    case 'mirror': {
      // In world cells, so "at" means the same plane whatever the object's turn.
      const o = target(doc, op, state);
      const box = worldBounds([o]);
      if (!box) return `“${o.name}” is empty`;
      const a = axis(op, 'axis', 'x');
      const c2 = op.at === undefined ? mirrorCenterOf(box)[a]! : Math.round(num(op, 'at') * 2);
      const keep = str(op, 'keep', 'min');
      if (!['min', 'max', 'both'].includes(keep))
        throw new CliError(`“keep” must be min, max or both, got "${keep}"`);
      const t = worldTransform(o);
      if (!isOnGrid(t))
        throw new CliError(
          `“${o.name}” is turned off the grid: {"op":"bake"} makes it voxels first`,
        );
      const voxels: number[] = [];
      eachVoxel(o, (x, y, z, c) => voxels.push(...cellToWorld(t, x, y, z), c));
      // The side kept is copied over the other, which is cleared first; “both” only adds.
      const side = (v: number) => Math.sign(c2 - (2 * v + 1));
      const keptSide = keep === 'min' ? 1 : keep === 'max' ? -1 : 0;
      const clear: number[] = [];
      const writes: number[] = [];
      for (let i = 0; i < voxels.length; i += 4) {
        const p = [voxels[i]!, voxels[i + 1]!, voxels[i + 2]!];
        const s = side(p[a]!);
        if (keptSide !== 0 && s === -keptSide) clear.push(p[0]!, p[1]!, p[2]!);
        if (keptSide !== 0 && s !== keptSide) continue;
        const m = [...p];
        m[a] = mirrorCoord(p[a]!, c2);
        writes.push(m[0]!, m[1]!, m[2]!, voxels[i + 3]!);
      }
      const tx = new VoxelTransaction();
      let changed = 0;
      for (let i = 0; i < clear.length; i += 3) {
        tx.set(o, ...cellToLocal(t, clear[i]!, clear[i + 1]!, clear[i + 2]!), 0);
        changed++;
      }
      for (let i = 0; i < writes.length; i += 4) {
        const l = cellToLocal(t, writes[i]!, writes[i + 1]!, writes[i + 2]!);
        if (keep === 'both' && o.volume.get(...l)) continue;
        tx.set(o, ...l, writes[i + 3]!);
        changed++;
      }
      const cmd = tx.commit('Mirror');
      if (cmd) doc.history.push(cmd);
      return drawn(o, changed, report);
    }
    case 'program': {
      let source: string;
      if (typeof op.source === 'string') source = op.source;
      else if (typeof op.file === 'string') {
        if (!state.readText) throw new CliError('cannot read files here');
        source = state.readText(op.file);
      } else throw new CliError('needs "source" (code) or "file" (a path)');
      const params: Record<string, number> = {};
      if (op.params !== undefined) {
        if (!op.params || typeof op.params !== 'object' || Array.isArray(op.params))
          throw new CliError('“params” must be an object of numbers');
        for (const [k, v] of Object.entries(op.params)) {
          if (!isNum(v)) throw new CliError(`parameter “${k}” must be a number`);
          params[k] = v;
        }
      }
      const replace = op.object !== undefined ? findObject(doc, op.object) : undefined;
      const { result, object } = buildProgram(doc, {
        source,
        params,
        ...(op.name !== undefined ? { name: str(op, 'name') } : {}),
        ...(op.at !== undefined ? { at: vec(op, 'at') } : {}),
        ...(replace ? { replace } : {}),
        ...(op.parent !== undefined ? { parent: findGroup(doc, op.parent) } : {}),
      });
      if (!object) {
        const e = result.error!;
        throw new CliError(`program error${e.line ? ` at line ${e.line}` : ''}: ${e.message}`);
      }
      state.current = object;
      report.touched.add(object);
      const shown = result.params.map((p) => `${p.name}=${p.value}`).join(', ');
      const logs = result.log.length ? ` log: ${result.log.join(' | ')}` : '';
      return `program “${object.name}” #${object.id}: ${result.colors.length} voxels${shown ? ` (${shown})` : ''}${logs}`;
    }
    case 'move': {
      const node = nodeOf(doc, op, state);
      const t = node.transform;
      const to = optVec(op, 'to');
      const by = optVec(op, 'by');
      if (!to && !by) throw new CliError('needs "to" [x, y, z] or "by" [dx, dy, dz]');
      const p = to ?? [t.x + by![0], t.y + by![1], t.z + by![2]];
      doc.history.execute(
        new TransformCommand('Move', [node], [t], [{ ...t, x: p[0], y: p[1], z: p[2] }]),
      );
      if (node.kind === 'object') report.touched.add(node);
      return `“${node.name}” at ${p.join(', ')}`;
    }
    case 'pivot': {
      const node = nodeOf(doc, op, state);
      const at = field(op, 'at', isPoint, 'three numbers [x, y, z], whole or halves');
      const p = worldToLocal(worldTransform(node), ...at).map((v) => Math.round(v * 2) / 2 || 0);
      doc.history.execute(new SetPivotCommand(node, p as Vec3));
      return `“${node.name}” turns about ${at.join(', ')}`;
    }
    case 'bake': {
      const node = nodeOf(doc, op, state);
      const command = bakeTurns([node]);
      if (!command) return `“${node.name}” is on the grid already`;
      doc.history.execute(command);
      if (node.kind === 'object') report.touched.add(node);
      return `“${node.name}” turned into voxels on the grid`;
    }
    case 'rotate':
    case 'flip': {
      const node = nodeOf(doc, op, state);
      const a = axis(op);
      if (op.op === 'flip') orientNodes(doc, [node], reflection(a), 'Flip');
      else if (op.degrees !== undefined) {
        const centre = turnCentre([node]);
        if (centre) turnNodes(doc, [node], axisTurn(a, num(op, 'degrees')), centre, 'Rotate');
      } else {
        const turns = (((int(op, 'turns', 1) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
        for (let i = 0; i < turns; i++) orientNodes(doc, [node], quarterTurn(a), 'Rotate');
      }
      if (node.kind === 'object') report.touched.add(node);
      return `“${node.name}” ${op.op === 'flip' ? 'flipped' : 'turned'} about ${'xyz'[a]}`;
    }
    case 'duplicate': {
      const node = nodeOf(doc, op, state);
      const [copy] = duplicateNodes(doc, [node]);
      if (!copy) throw new CliError('nothing to copy');
      if (op.name !== undefined)
        doc.history.execute(new NodePropertyCommand('Rename', copy, 'name', str(op, 'name')));
      const by = optVec(op, 'by');
      if (by) {
        const t = copy.transform;
        doc.history.execute(
          new TransformCommand(
            'Move',
            [copy],
            [t],
            [{ ...t, x: t.x + by[0], y: t.y + by[1], z: t.z + by[2] }],
          ),
        );
      }
      if (copy.kind === 'object') state.current = copy;
      return `copy “${copy.name}” #${copy.id}`;
    }
    case 'delete': {
      const node = findNode(doc, op.object);
      removeNodes(doc, [node]);
      if (state.current && !state.current.parent) state.current = null;
      return `deleted “${node.name}”`;
    }
    case 'rename': {
      const node = nodeOf(doc, op, state);
      const name = str(op, 'name');
      doc.history.execute(new NodePropertyCommand('Rename', node, 'name', name));
      return `#${node.id} is “${name}”`;
    }
    case 'hide':
    case 'show': {
      const node = findNode(doc, op.object);
      doc.history.execute(new NodePropertyCommand('Hide', node, 'hidden', op.op === 'hide'));
      return `“${node.name}” ${op.op === 'hide' ? 'hidden' : 'shown'}`;
    }
    case 'group': {
      const items = op.objects;
      if (!Array.isArray(items) || items.length === 0)
        throw new CliError('“objects” must list the nodes to group');
      const group = groupNodes(
        doc,
        items.map((r) => findNode(doc, r)),
        str(op, 'name', 'Group'),
      );
      return group ? `group “${group.name}” #${group.id}` : 'nothing grouped';
    }
    case 'boolean': {
      const kind = str(op, 'mode', 'union') as BooleanOp;
      if (!['union', 'subtract', 'intersect'].includes(kind))
        throw new CliError(`“mode” must be union, subtract or intersect, got "${kind}"`);
      const into = findObject(doc, op.object);
      const tools = op.tools;
      if (!Array.isArray(tools) || tools.length === 0)
        throw new CliError('“tools” must list the objects to combine with');
      const cmd = booleanObjects(
        doc,
        into,
        tools.map((r) => findObject(doc, r)),
        kind,
      );
      if (cmd) doc.history.push(cmd);
      report.touched.add(into);
      state.current = into;
      return `${kind}: “${into.name}” has ${into.volume.voxelCount} voxels`;
    }
    case 'palette': {
      const id = int(op, 'id');
      if (id < 1 || id > 255) throw new CliError('“id” must be 1…255');
      const rgba = fromHex(str(op, 'color'));
      if (rgba === null) throw new CliError('“color” must be #rrggbb');
      const entry = doc.palette.entry(id);
      const next = {
        ...entry,
        color: rgba,
        name: op.name !== undefined ? str(op, 'name') : entry.name,
      };
      doc.history.execute(new PaletteEntriesCommand('Palette', doc.palette, [id], [next]));
      return `palette ${id} = ${colorName(doc, id)}`;
    }
    default:
      throw new CliError(`unknown op; run “vox help ops” for the list`);
  }
}

/** Every voxel of an object, collected first so the visitor may write to it. */
function eachVoxel(o: VoxelObject, f: (x: number, y: number, z: number, c: number) => void): void {
  const cells: number[] = [];
  forEachVoxel(o.volume, (x, y, z, c) => cells.push(x, y, z, c));
  for (let i = 0; i < cells.length; i += 4)
    f(cells[i]!, cells[i + 1]!, cells[i + 2]!, cells[i + 3]!);
}
