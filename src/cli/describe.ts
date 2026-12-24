import { keyFrames } from '../core/animation';
import { forEachVoxel } from '../core/boolean';
import type { VoxelDocument } from '../core/document';
import { colorCounts } from '../core/palette-edit';
import { worldPivot } from '../core/pivot';
import { type GroupNode, type SceneNode, type VoxelObject, worldTransform } from '../core/scene';
import { worldBounds } from '../core/scene-edit';
import { cellToLocal, turnOf } from '../core/transform';
import { anglesOfTurn } from '../core/turn';
import type { Box } from '../core/volume';
import { CliError, colorName } from './model';

/**
 * What the command line says about a document (docs/cli.md): the scene as a tree, the palette
 * in use and slices of an object as text, each also as JSON for programs.
 */

const short = (v: number) => +v.toFixed(2);

const boxText = (b: Box | null) =>
  b
    ? `${b.minX},${b.minY},${b.minZ} … ${b.maxX},${b.maxY},${b.maxZ} (${b.maxX - b.minX + 1}×${b.maxY - b.minY + 1}×${b.maxZ - b.minZ + 1})`
    : 'empty';

const boxJson = (b: Box | null) =>
  b
    ? {
        min: [b.minX, b.minY, b.minZ],
        max: [b.maxX, b.maxY, b.maxZ],
        size: [b.maxX - b.minX + 1, b.maxY - b.minY + 1, b.maxZ - b.minZ + 1],
      }
    : null;

function nodeJson(doc: VoxelDocument, node: SceneNode): Record<string, unknown> {
  const t = node.transform;
  const common = {
    id: node.id,
    name: node.name,
    kind: node.kind,
    at: [t.x, t.y, t.z],
    ...(t.orientation ? { orientation: t.orientation } : {}),
    ...(t.turn ? { degrees: anglesOfTurn(turnOf(t).turn) } : {}),
    ...(node.pivot ? { pivot: worldPivot(node) } : {}),
    ...(keyFrames(node).length > 0 ? { keys: keyFrames(node) } : {}),
    ...(node.hidden ? { hidden: true } : {}),
  };
  if (node.kind === 'group')
    return {
      ...common,
      world: boxJson(worldBounds([node])),
      children: node.children.map((c) => nodeJson(doc, c)),
    };
  return {
    ...common,
    voxels: node.volume.voxelCount,
    local: boxJson(node.volume.getBounds()),
    world: boxJson(worldBounds([node])),
    colors: usedColors(doc, node),
    ...(node.program
      ? { program: { params: node.program.params, lines: node.program.source.split('\n').length } }
      : {}),
  };
}

/** Palette ids in an object with their counts, most used first. */
function usedColors(
  doc: VoxelDocument,
  o: VoxelObject,
): { id: number; hex: string; count: number }[] {
  const counts = new Map<number, number>();
  forEachVoxel(o.volume, (_x, _y, _z, c) => counts.set(c, (counts.get(c) ?? 0) + 1));
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({ id, hex: colorName(doc, id), count }));
}

export function infoJson(doc: VoxelDocument): unknown {
  return {
    axes: 'Y up; front looks from +Z; right from +X',
    objects: doc.scene.objects().length,
    voxels: doc.scene.objects().reduce((n, o) => n + o.volume.voxelCount, 0),
    world: boxJson(worldBounds(doc.scene.root.children)),
    scene: doc.scene.root.children.map((n) => nodeJson(doc, n)),
  };
}

export function infoText(doc: VoxelDocument): string {
  const lines: string[] = [];
  const objects = doc.scene.objects();
  const total = objects.reduce((n, o) => n + o.volume.voxelCount, 0);
  lines.push(
    `${objects.length} objects, ${total} voxels; world ${boxText(worldBounds(doc.scene.root.children))}`,
  );
  lines.push('Axes: Y up, front looks from +Z, right from +X. Boxes are inclusive world cells.');
  const visit = (g: GroupNode, indent: string) => {
    for (const n of g.children) {
      const t = n.transform;
      const flags = [
        n.hidden ? 'hidden' : '',
        t.orientation ? `orientation ${t.orientation}` : '',
        t.turn
          ? `turned ${anglesOfTurn(turnOf(t).turn)
              .map((a) => +a.toFixed(1))
              .join(', ')}° (X, Y, Z)`
          : '',
        n.pivot ? `pivot ${worldPivot(n).map(short).join(',')}` : '',
        keyFrames(n).length > 0 ? `keys on frames ${keyFrames(n).join(', ')}` : '',
        n.kind === 'object' && n.program
          ? `program(${Object.entries(n.program.params)
              .map(([k, v]) => `${k}=${v}`)
              .join(', ')})`
          : '',
      ].filter(Boolean);
      const at = `at ${[t.x, t.y, t.z].map(short).join(',')}`;
      if (n.kind === 'group') {
        lines.push(
          `${indent}[group] #${n.id} “${n.name}” ${at}${flags.length ? `; ${flags.join('; ')}` : ''}`,
        );
        visit(n, `${indent}  `);
      } else {
        const colors = usedColors(doc, n)
          .slice(0, 8)
          .map((c) => `${c.id}${c.hex}×${c.count}`)
          .join(' ');
        lines.push(
          `${indent}#${n.id} “${n.name}” ${at}: ${n.volume.voxelCount} voxels, ${boxText(worldBounds([n]))}${flags.length ? `; ${flags.join('; ')}` : ''}`,
        );
        if (colors) lines.push(`${indent}  colours: ${colors}`);
      }
    }
  };
  visit(doc.scene.root, '  ');
  return lines.join('\n');
}

/** The palette: every entry, or only those in use, with how many voxels use them. */
export function paletteList(
  doc: VoxelDocument,
  all: boolean,
): { id: number; hex: string; count: number; name?: string }[] {
  const counts = colorCounts(doc.scene);
  const out = [];
  for (let id = 1; id <= 255; id++) {
    if (!doc.palette.has(id)) continue;
    const count = counts[id] ?? 0;
    if (!all && count === 0) continue;
    const name = doc.palette.entry(id).name;
    out.push({ id, hex: colorName(doc, id), count, ...(name ? { name } : {}) });
  }
  return out;
}

const SYMBOLS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@$%&*+=?';

export interface Slice {
  axis: 'x' | 'y' | 'z';
  at: number;
  /** Rows as text, one symbol per cell, '.' empty. */
  rows: string[];
  /** Symbol → palette id and colour. */
  legend: Record<string, { id: number; hex: string }>;
  /** What the columns and rows count along, from the first. */
  columns: { axis: string; from: number; to: number };
  rowsAlong: { axis: string; from: number; to: number };
}

/**
 * One layer of an object in world cells, as text. Each reads the way it looks from outside:
 * a Y layer as from the top (columns X left to right, rows Z back to front), a Z layer as from
 * the front (columns X, rows Y top to bottom), an X layer as from the right (columns Z front
 * to back, rows Y top to bottom).
 */
export function slice(
  doc: VoxelDocument,
  o: VoxelObject,
  axis: 'x' | 'y' | 'z',
  at: number,
): Slice {
  const b = worldBounds([o]);
  if (!b) throw new CliError(`“${o.name}” is empty`);
  const t = worldTransform(o);
  const lo = [b.minX, b.minY, b.minZ];
  const hi = [b.maxX, b.maxY, b.maxZ];
  // [column axis, column direction, row axis, row direction]
  const layout: Record<string, [number, 1 | -1, number, 1 | -1]> = {
    y: [0, 1, 2, 1], // from the top: X right, Z down (front at the bottom)
    z: [0, 1, 1, -1], // from the front: X right, Y up
    x: [2, -1, 1, -1], // from the right: -Z right (front on the left), Y up
  };
  const [ca, cd, ra, rd] = layout[axis]!;
  const k = { x: 0, y: 1, z: 2 }[axis];
  const legend: Slice['legend'] = {};
  const sym = new Map<number, string>();
  const rows: string[] = [];
  const range = (a: number, dir: number) =>
    (dir > 0 ? [lo[a]!, hi[a]!] : [hi[a]!, lo[a]!]) as [number, number];
  const [r0, r1] = range(ra, rd);
  const [c0, c1] = range(ca, cd);
  for (let r = r0; rd > 0 ? r <= r1 : r >= r1; r += rd) {
    let row = '';
    for (let c = c0; cd > 0 ? c <= c1 : c >= c1; c += cd) {
      const p = [0, 0, 0];
      p[k] = at;
      p[ca] = c;
      p[ra] = r;
      const v = o.volume.get(...cellToLocal(t, p[0]!, p[1]!, p[2]!));
      if (!v) {
        row += '.';
        continue;
      }
      let s = sym.get(v);
      if (!s) {
        s = SYMBOLS[sym.size] ?? '#';
        sym.set(v, s);
        if (s !== '#' || !legend['#'])
          legend[s] = { id: s === '#' ? -1 : v, hex: s === '#' ? 'many' : colorName(doc, v) };
      }
      row += s;
    }
    rows.push(row);
  }
  const names = 'xyz';
  return {
    axis,
    at,
    rows,
    legend,
    columns: { axis: names[ca]!, from: c0, to: c1 },
    rowsAlong: { axis: names[ra]!, from: r0, to: r1 },
  };
}

export function sliceText(s: Slice): string {
  const head = `${s.axis} = ${s.at}: columns ${s.columns.axis} ${s.columns.from}→${s.columns.to}, rows ${s.rowsAlong.axis} ${s.rowsAlong.from}→${s.rowsAlong.to}`;
  const legend = Object.entries(s.legend)
    .map(([k, v]) => `${k}=${v.id}${v.hex}`)
    .join(' ');
  return [head, ...s.rows, legend ? `legend: ${legend}` : 'legend: (empty layer)'].join('\n');
}
