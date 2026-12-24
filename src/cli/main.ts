import { DEFAULT_EXPORT, type ExportSettings, exportMeshes, MESH_FORMATS } from '../app/export';
import type { MeshFormat } from '../app/export-settings';
import { cellPalette, cellsToVolume, voxelizeMesh } from '../app/mesh-import';
import { MAX_VOXELIZE_SIZE } from '../app/mesh-import-settings';
import { VoxelDocument } from '../core/document';
import { isHidden, type VoxelObject } from '../core/scene';
import { worldBounds } from '../core/scene-edit';
import { readMesh } from '../formats/mesh-import';
import { encodePng } from '../formats/png';
import { zip } from '../formats/zip';
import { infoJson, infoText, paletteList, slice, sliceText } from './describe';
import { HELP, helpTopic } from './help';
import { buildProgram, CliError, findObject, openDocument, saveDocument } from './model';
import { applyOps } from './ops';
import { parseView, renderSheet, VIEWS, type View } from './render';

/**
 * The command line (docs/cli.md): `vox <command> …` over .vox files, for people and for
 * agents. Each command opens the file, does one thing through the document's commands and
 * writes the file back, so whatever it makes opens in the editor as if drawn there.
 *
 * Everything outside the process comes through `CliIo`; that keeps this layer free of Node
 * and lets tests run commands against files in memory.
 */
export interface CliIo {
  /** The file's bytes, or null when there is none. */
  read(path: string): Uint8Array | null;
  write(path: string, bytes: Uint8Array): void;
  /** Compresses into the zlib format, for pictures; without it they are bigger. */
  deflate?(bytes: Uint8Array): Uint8Array;
  /** All of standard input as text. */
  stdin(): string;
  out(text: string): void;
  err(text: string): void;
}

interface Args {
  positional: string[];
  options: Map<string, string[]>;
}

/** `--name value`, `--name=value` and bare `--flag`; an option may repeat. */
export function parseArgs(argv: readonly string[], flags: ReadonlySet<string>): Args {
  const positional: string[] = [];
  const options = new Map<string, string[]>();
  const add = (k: string, v: string) => options.set(k, [...(options.get(k) ?? []), v]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '-' || !a.startsWith('-') || /^-\d/.test(a)) {
      positional.push(a);
      continue;
    }
    const m = /^--?([a-z][\w-]*)(?:=(.*))?$/i.exec(a);
    if (!m) throw new CliError(`Cannot read the option “${a}”`);
    const name = m[1]!;
    if (m[2] !== undefined) add(name, m[2]);
    else if (flags.has(name)) add(name, 'true');
    else {
      const v = argv[i + 1];
      if (v === undefined) throw new CliError(`--${name} needs a value`);
      add(name, v);
      i++;
    }
  }
  return { positional, options };
}

const FLAGS = new Set([
  'smooth',
  'json',
  'all',
  'force',
  'no-grid',
  'separate',
  'hollow',
  'quiet',
  'help',
  'h',
  'dry',
]);

const opt = (a: Args, name: string): string | undefined => a.options.get(name)?.at(-1);

function intOpt(a: Args, name: string, fallback: number, min: number, max: number): number {
  const v = opt(a, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new CliError(`--${name} must be a whole number ${min}…${max}`);
  return n;
}

function vecOpt(a: Args, name: string): [number, number, number] | undefined {
  const v = opt(a, name);
  if (v === undefined) return undefined;
  const p = v.split(/[ ,]+/).map(Number);
  if (p.length !== 3 || !p.every(Number.isInteger))
    throw new CliError(`--${name} must be x,y,z in whole numbers`);
  return p as [number, number, number];
}

function need(a: Args, index: number, what: string): string {
  const v = a.positional[index];
  if (v === undefined) throw new CliError(`Missing ${what}; see “vox help”`);
  return v;
}

const isVox = (path: string) => /\.vox$/i.test(path);

/** Runs one command line; returns the exit code. */
export function runCli(argv: readonly string[], io: CliIo): number {
  const [command, ...rest] = argv;
  try {
    if (!command || command === 'help' || command === '--help' || command === '-h') {
      io.out(rest[0] ? helpTopic(rest[0]) : HELP);
      return 0;
    }
    const a = parseArgs(rest, FLAGS);
    if (a.options.has('help') || a.options.has('h')) {
      io.out(helpTopic(command));
      return 0;
    }
    COMMANDS[command]
      ? COMMANDS[command](a, io)
      : (() => {
          throw new CliError(`Unknown command “${command}”; see “vox help”`);
        })();
    return 0;
  } catch (e) {
    if (e instanceof CliError) {
      io.err(`vox: ${e.message}`);
      return 1;
    }
    io.err(`vox: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    return 1;
  }
}

function load(io: CliIo, path: string, mustExist: boolean): VoxelDocument {
  if (!isVox(path)) throw new CliError(`“${path}” is not a .vox file`);
  const bytes = io.read(path);
  if (!bytes && mustExist) throw new CliError(`No file “${path}”`);
  try {
    return openDocument(bytes);
  } catch (e) {
    throw new CliError(`Cannot read “${path}”: ${e instanceof Error ? e.message : e}`);
  }
}

function save(io: CliIo, path: string, doc: VoxelDocument): void {
  if (!isVox(path)) throw new CliError(`“${path}” is not a .vox file`);
  try {
    io.write(path, saveDocument(doc));
  } catch (e) {
    throw new CliError(`Cannot write “${path}”: ${e instanceof Error ? e.message : e}`);
  }
}

function views(a: Args): View[] {
  const list = (opt(a, 'view') ?? 'iso,front,right,top')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 1 && list[0] === 'all') return Object.values(VIEWS);
  return list.map((s) => {
    const v = parseView(s);
    if (!v)
      throw new CliError(
        `Unknown view “${s}”: ${Object.keys(VIEWS).join(', ')}, all, or yaw:pitch`,
      );
    return v;
  });
}

function render(doc: VoxelDocument, a: Args, io: CliIo, out: string): void {
  const vs = views(a);
  const size = intOpt(a, 'size', vs.length > 1 ? 400 : 640, 64, 4096);
  const names = opt(a, 'objects');
  const objects = names
    ? names.split(',').map((n) => findObject(doc, /^\d+$/.test(n) ? +n : n.trim()))
    : undefined;
  const img = renderSheet(doc, vs, {
    width: size,
    height: size,
    grid: !a.options.has('no-grid'),
    ...(objects ? { objects } : {}),
    ...(opt(a, 'columns') ? { columns: intOpt(a, 'columns', 2, 1, 16) } : {}),
  });
  io.write(out, encodePng(img.width, img.height, img.rgba, io.deflate));
  io.out(`rendered ${vs.map((v) => v.name).join(', ')} → ${out} (${img.width}×${img.height})`);
}

/** The short state after a change: what each touched object now holds, in world cells. */
function summary(objects: Iterable<VoxelObject>): string[] {
  return [...objects].map((o) => {
    const b = worldBounds([o]);
    const box = b ? `, ${b.minX},${b.minY},${b.minZ} … ${b.maxX},${b.maxY},${b.maxZ}` : ', empty';
    return `  “${o.name}” #${o.id}: ${o.volume.voxelCount} voxels${box}`;
  });
}

function readSource(a: Args, io: CliIo, index: number, inline: string, what: string): string {
  const code = opt(a, inline);
  if (code !== undefined) return code;
  const path = a.positional[index];
  if (path === undefined)
    throw new CliError(`Give ${what} as a file, “-” for standard input, or --${inline}`);
  if (path === '-') return io.stdin();
  const bytes = io.read(path);
  if (!bytes) throw new CliError(`No file “${path}”`);
  return new TextDecoder().decode(bytes);
}

const COMMANDS: Record<string, (a: Args, io: CliIo) => void> = {
  new(a, io) {
    const path = need(a, 0, 'the file to create');
    if (io.read(path) && !a.options.has('force'))
      throw new CliError(`“${path}” exists; --force replaces it`);
    const doc = VoxelDocument.createEmpty();
    const name = opt(a, 'name');
    if (name) doc.scene.objects()[0]!.name = name;
    save(io, path, doc);
    io.out(`created ${path}`);
  },

  info(a, io) {
    const doc = load(io, need(a, 0, 'the .vox file'), true);
    io.out(a.options.has('json') ? JSON.stringify(infoJson(doc), null, 1) : infoText(doc));
  },

  palette(a, io) {
    const doc = load(io, need(a, 0, 'the .vox file'), true);
    const list = paletteList(doc, a.options.has('all'));
    if (a.options.has('json')) io.out(JSON.stringify(list));
    else
      io.out(
        list.length
          ? list
              .map(
                (e) =>
                  `${String(e.id).padStart(3)} ${e.hex}${e.count ? ` ×${e.count}` : ''}${e.name ? ` ${e.name}` : ''}`,
              )
              .join('\n')
          : 'no colours in use; --all lists the whole palette',
      );
  },

  apply(a, io) {
    const path = need(a, 0, 'the .vox file');
    const doc = load(io, path, false);
    const text = readSource(a, io, 1, 'ops', 'the steps (JSON)');
    let ops: unknown;
    try {
      ops = JSON.parse(text);
    } catch (e) {
      throw new CliError(`The steps are not JSON: ${e instanceof Error ? e.message : e}`);
    }
    const report = applyOps(doc, ops, {
      current: null,
      readText: (p) => {
        const b = io.read(p);
        if (!b) throw new CliError(`No file “${p}”`);
        return new TextDecoder().decode(b);
      },
    });
    const out = opt(a, 'out') ?? path;
    if (!a.options.has('dry')) save(io, out, doc);
    if (!a.options.has('quiet')) {
      io.out(report.lines.join('\n'));
      const touched = [...report.touched].filter((o) => o.parent);
      if (touched.length) io.out(['now:', ...summary(touched)].join('\n'));
    }
    io.out(a.options.has('dry') ? 'dry run: nothing saved' : `saved ${out}`);
    const shot = opt(a, 'render');
    if (shot) render(doc, a, io, shot);
  },

  program(a, io) {
    const path = need(a, 0, 'the .vox file');
    const doc = load(io, path, false);
    const source = readSource(a, io, 1, 'code', 'the program');
    const params: Record<string, number> = {};
    for (const p of a.options.get('param') ?? []) {
      const m = /^([^=]+)=(.+)$/.exec(p);
      const v = m ? Number(m[2]) : Number.NaN;
      if (!m || !Number.isFinite(v)) throw new CliError(`--param needs name=number, got “${p}”`);
      params[m[1]!.trim()] = v;
    }
    const target = opt(a, 'object');
    const replace =
      target !== undefined ? findObject(doc, /^\d+$/.test(target) ? +target : target) : undefined;
    const at = vecOpt(a, 'at');
    const name = opt(a, 'name');
    const { result, object } = buildProgram(doc, {
      source,
      params,
      ...(name ? { name } : {}),
      ...(at ? { at } : {}),
      ...(replace ? { replace } : {}),
    });
    for (const line of result.log) io.out(`log: ${line}`);
    if (!object) {
      const e = result.error!;
      throw new CliError(
        `program error${e.line ? ` at line ${e.line}` : ''}: ${e.message} (nothing saved)`,
      );
    }
    if (result.params.length)
      io.out(
        `params: ${result.params.map((p) => `${p.name}=${p.value} [${p.min}…${p.max} step ${p.step}]`).join('; ')}`,
      );
    io.out(`built in ${result.ms} ms:`);
    io.out(summary([object]).join('\n'));
    save(io, path, doc);
    io.out(`saved ${path}`);
    const shot = opt(a, 'render');
    if (shot) render(doc, a, io, shot);
  },

  render(a, io) {
    const doc = load(io, need(a, 0, 'the .vox file'), true);
    const out = need(a, 1, 'the .png to write');
    if (!/\.png$/i.test(out)) throw new CliError('The picture is written as .png');
    render(doc, a, io, out);
  },

  slice(a, io) {
    const doc = load(io, need(a, 0, 'the .vox file'), true);
    const ref = opt(a, 'object');
    const objects = doc.scene.objects().filter((o) => !o.volume.isEmpty);
    const o =
      ref !== undefined
        ? findObject(doc, /^\d+$/.test(ref) ? +ref : ref)
        : objects.length === 1
          ? objects[0]!
          : null;
    if (!o)
      throw new CliError(
        `Say which object with --object (${objects.map((x) => `“${x.name}”`).join(', ')})`,
      );
    const axis = (opt(a, 'axis') ?? 'y').toLowerCase();
    if (axis !== 'x' && axis !== 'y' && axis !== 'z')
      throw new CliError('--axis must be x, y or z');
    const b = worldBounds([o]);
    if (!b) throw new CliError(`“${o.name}” is empty`);
    const k = { x: 0, y: 1, z: 2 }[axis];
    const [lo, hi] = [[b.minX, b.minY, b.minZ][k]!, [b.maxX, b.maxY, b.maxZ][k]!];
    const atText = opt(a, 'at');
    const layers =
      atText === undefined || atText === 'all' ? range(lo, hi) : atText.split(',').map(Number);
    if (layers.some((n) => !Number.isInteger(n)))
      throw new CliError('--at must be whole numbers or “all”');
    if (layers.length > 512) throw new CliError('More than 512 layers; pick some with --at');
    const slices = layers.map((n) => slice(doc, o, axis, n));
    io.out(a.options.has('json') ? JSON.stringify(slices) : slices.map(sliceText).join('\n\n'));
  },

  export(a, io) {
    const doc = load(io, need(a, 0, 'the .vox file'), true);
    const out = need(a, 1, 'the file to write');
    const given = out.toLowerCase().split('.').pop();
    const ext = (given === 'zip' ? 'level' : given) as MeshFormat;
    if (!MESH_FORMATS.includes(ext) || given === 'level')
      throw new CliError(
        `Export writes ${MESH_FORMATS.filter((f) => f !== 'level').join(', ')}, and a level as zip`,
      );
    const pivot = opt(a, 'pivot') ?? 'bottom';
    if (!['bottom', 'center', 'own', 'world'].includes(pivot))
      throw new CliError('--pivot must be bottom, center, own or world');
    const scale = Number(opt(a, 'scale') ?? 1);
    if (!(scale > 0)) throw new CliError('--scale must be above 0');
    const base = out.replace(/\.[^./\\]+$/, '');
    const dir = base.replace(/[^/\\]+$/, '');
    const name = base.slice(dir.length);
    const s: ExportSettings = {
      ...DEFAULT_EXPORT,
      format: ext,
      pivot: pivot as ExportSettings['pivot'],
      scale,
      separate: a.options.has('separate'),
      axes: opt(a, 'axes') === 'z-up' ? 'z-up' : 'y-up',
      names: a.options.has('separate') ? `${name}-{object}` : name,
      smooth: a.options.has('smooth'),
      colorLimit: intOpt(a, 'colors', 0, 0, 255),
    };
    const objects = doc.scene.objects().filter((o) => !isHidden(o));
    const { files, quads } = exportMeshes(doc, objects, name, s);
    if (ext === 'level') {
      if (files.length > 0) io.write(out, zip(files));
      io.out(`${quads} quads → ${out}: ${files.map((f) => f.name).join(', ')}`);
      return;
    }
    for (const f of files) io.write(dir + f.name, f.data);
    io.out(`${quads} quads → ${files.map((f) => dir + f.name).join(', ')}`);
  },

  import(a, io) {
    const src = need(a, 0, 'the model (.glb, .gltf, .obj or .stl)');
    const out = need(a, 1, 'the .vox to write');
    if (!a.options.has('force') && io.read(out))
      throw new CliError(`“${out}” exists; --force replaces it`);
    const bytes = io.read(src);
    if (!bytes) throw new CliError(`No file “${src}”`);
    const files = [{ name: src, bytes }];
    // Companions next to the model: .bin and .mtl by the same name.
    for (const ext of ['bin', 'mtl']) {
      const p = src.replace(/\.[^.]+$/, `.${ext}`);
      const b = p !== src ? io.read(p) : null;
      if (b) files.push({ name: p, bytes: b });
    }
    const size = intOpt(a, 'size', 64, 4, MAX_VOXELIZE_SIZE);
    const up = opt(a, 'up') ?? 'auto';
    if (!['auto', 'y', 'z'].includes(up)) throw new CliError('--up must be auto, y or z');
    const mesh = readMesh(files);
    const cells = voxelizeMesh(
      mesh,
      mesh.images.map(() => null),
      { size, solid: !a.options.has('hollow'), up: up as 'auto', target: 'new' },
      [0.8, 0.8, 0.8],
    );
    const doc = new VoxelDocument();
    cellPalette(cells).forEach((color, i) => {
      doc.palette.setEntry(i + 1, { ...doc.palette.entry(i + 1), color });
    });
    const name = src.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '') || 'Model';
    const object = doc.scene.createObject(name, cellsToVolume(cells, doc.palette));
    object.transform = {
      x: -Math.floor(cells.size[0] / 2),
      y: 0,
      z: -Math.floor(cells.size[2] / 2),
      orientation: 0,
    };
    doc.scene.attach(object, doc.scene.root);
    save(io, out, doc);
    io.out(
      `${object.volume.voxelCount} voxels (${cells.size.join('×')}) → ${out}${mesh.images.length ? '; textures are not read here, materials give the colours' : ''}`,
    );
  },
};

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}
