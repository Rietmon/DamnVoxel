import { ProgramCommand, programPalette, resultVolume } from '../app/programs';
import { nearestPaletteId } from '../core/clipboard';
import { fromHex, toHex } from '../core/color';
import { VoxelDocument } from '../core/document';
import { CompositeCommand } from '../core/history';
import type { GroupNode, SceneNode, VoxelObject } from '../core/scene';
import { InsertNodeCommand, removeNodeCommand } from '../core/scene-edit';
import { readVox } from '../io/vox-read';
import { writeVox } from '../io/vox-write';
import { type ProgramResult, runProgram } from '../kernels/program';

/**
 * The document side of the command line (docs/cli.md): opening and saving files, finding
 * objects by name or id, colours from ids or hex, building program objects.
 */

/** A mistake in what the caller asked for: shown as is, without a stack. */
export class CliError extends Error {}

/** A file as the command line reads it: a .vox, or a new document when there is none. */
export function openDocument(bytes: Uint8Array | null): VoxelDocument {
  return bytes ? readVox(bytes) : VoxelDocument.createEmpty();
}

export function saveDocument(doc: VoxelDocument): Uint8Array {
  doc.history.markSaved();
  return writeVox(doc);
}

/** Every node in tree order (groups included, the root not). */
export function allNodes(doc: VoxelDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (g: GroupNode) => {
    for (const child of g.children) {
      out.push(child);
      if (child.kind === 'group') visit(child);
    }
  };
  visit(doc.scene.root);
  return out;
}

/** A node by id (a number or "#12") or by name: exact first, then ignoring case. */
export function findNode(doc: VoxelDocument, ref: unknown): SceneNode {
  const nodes = allNodes(doc);
  const id =
    typeof ref === 'number'
      ? ref
      : typeof ref === 'string' && /^#\d+$/.test(ref)
        ? +ref.slice(1)
        : null;
  if (id !== null) {
    const node = nodes.find((n) => n.id === id);
    if (!node) throw new CliError(`No node with id ${id}`);
    return node;
  }
  if (typeof ref !== 'string' || ref === '')
    throw new CliError(`An object is a name or an id, not ${JSON.stringify(ref)}`);
  let found = nodes.filter((n) => n.name === ref);
  if (found.length === 0) found = nodes.filter((n) => n.name.toLowerCase() === ref.toLowerCase());
  if (found.length === 0) {
    const names = nodes.map((n) => `“${n.name}” (#${n.id})`).join(', ');
    throw new CliError(`No object “${ref}”; there are: ${names || 'none'}`);
  }
  if (found.length > 1)
    throw new CliError(
      `“${ref}” names ${found.length} nodes: ${found.map((n) => `#${n.id}`).join(', ')}; use an id`,
    );
  return found[0]!;
}

export function findObject(doc: VoxelDocument, ref: unknown): VoxelObject {
  const node = findNode(doc, ref);
  if (node.kind !== 'object') throw new CliError(`“${node.name}” is a group, not an object`);
  return node;
}

export function findGroup(doc: VoxelDocument, ref: unknown): GroupNode {
  if (ref === undefined || ref === null) return doc.scene.root;
  const node = findNode(doc, ref);
  if (node.kind !== 'group') throw new CliError(`“${node.name}” is an object, not a group`);
  return node;
}

/** A palette id from a number (1…255) or a colour (“#rrggbb”, the nearest palette entry). */
export function resolveColor(doc: VoxelDocument, value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 1 || value > 255 || !doc.palette.has(value))
      throw new CliError(`Colour ${value}: a palette id is a whole number 1…255`);
    return value;
  }
  if (typeof value === 'string') {
    const rgba = fromHex(value);
    if (rgba === null) throw new CliError(`Colour “${value}”: needs #rrggbb or a palette id`);
    return nearestPaletteId(doc.palette, rgba);
  }
  throw new CliError(`A colour is a palette id or “#rrggbb”, not ${JSON.stringify(value)}`);
}

export function colorName(doc: VoxelDocument, id: number): string {
  return doc.palette.has(id) ? toHex(doc.palette.color(id)) : '?';
}

export interface ProgramRequest {
  source: string;
  params?: Record<string, number>;
  /** A new object's name; ignored when replacing. */
  name?: string;
  /** World cell of the program's origin for a new object. */
  at?: [number, number, number];
  /** Rebuild this program object (or put a program into a plain one) instead of adding one. */
  replace?: VoxelObject;
  parent?: GroupNode;
}

/**
 * Runs a program and keeps it with its voxels, the way the editor's program window does: a new
 * object (or the replaced one) that stays editable as a program in the editor. A program with
 * an error changes nothing; the result says why.
 */
export function buildProgram(
  doc: VoxelDocument,
  r: ProgramRequest,
): { result: ProgramResult; object: VoxelObject | null } {
  const before = r.replace?.program;
  const params = { ...(before && before.source === r.source ? before.params : {}), ...r.params };
  const result = runProgram({ source: r.source, params, palette: programPalette(doc) });
  if (result.error) return { result, object: null };
  // Keep only parameters the program still declares, at the values it ran with.
  const spec = {
    source: r.source,
    params: Object.fromEntries(result.params.map((p) => [p.name, p.value])),
    graph: null,
    ...(r.replace?.program?.offset ? { offset: r.replace.program.offset } : {}),
  };
  if (r.replace) {
    const object = r.replace;
    const volume = resultVolume(result, spec.offset);
    doc.history.execute(
      new ProgramCommand(
        object,
        { volume: object.volume, spec: before ?? { source: '', params: {}, graph: null } },
        { volume, spec },
      ),
    );
    return { result, object };
  }
  const object = doc.scene.createObject(r.name ?? 'Program', resultVolume(result));
  object.program = spec;
  if (r.at) object.transform = { x: r.at[0], y: r.at[1], z: r.at[2], orientation: 0 };
  const parent = r.parent ?? doc.scene.root;
  const parts = [new InsertNodeCommand('Program', object, parent, parent.children.length)];
  // A new file's empty “Object 1” makes way for the first real object.
  const placeholder = soleEmptyObject(doc);
  if (placeholder) parts.unshift(removeNodeCommand(placeholder));
  doc.history.execute(new CompositeCommand('Program', parts));
  return { result, object };
}

/** The only object of a document, when it is empty and plain: what a new file starts with. */
export function soleEmptyObject(doc: VoxelDocument): VoxelObject | null {
  const objects = doc.scene.objects();
  const o = objects[0];
  return objects.length === 1 && o && o.volume.isEmpty && !o.program && o.parent === doc.scene.root
    ? o
    : null;
}
