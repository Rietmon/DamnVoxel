import { type CliIo, runCli } from './main';
import { CliError } from './model';

/**
 * The command line as an MCP server (docs/cli.md): the same commands as tools an AI agent calls
 * by name, with pictures returned in the answer. The protocol is JSON-RPC 2.0, a message a line;
 * the little of it that tools need is spelled out here, without a package.
 *
 * This file knows nothing of Node: `scripts/vox-mcp.ts` gives it the lines and the files.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

interface Prop {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  [more: string]: Json;
}

interface ToolSpec {
  name: string;
  title: string;
  description: string;
  props: Record<string, Prop>;
  required?: string[];
  readOnly?: boolean;
  /** The command line the call stands for. */
  argv(a: JsonObject): string[];
}

/** Protocol versions this server speaks, the newest first; for tools they are the same. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** Where a command writes the picture that goes into the answer. */
const PICTURE = 'picture.png';

const PATH: Prop = {
  type: 'string',
  description: 'The .vox file, relative to the server’s folder',
};
const OBJECT: Prop = { type: 'string', description: 'Object name or id' };
const VIEW: Prop = {
  type: 'string',
  description:
    'Views of the picture, comma-separated: iso, iso-fl, iso-br, iso-bl, front, back, right, left, top, bottom, all, or yaw:pitch in degrees',
};
const PICTURE_VIEW: Prop = {
  ...VIEW,
  description: `Return a picture of the result. ${VIEW.description}`,
};

/** `--name value` for every argument given; a flag for `true`. */
function options(a: JsonObject, names: Record<string, string>): string[] {
  return Object.entries(names).flatMap(([key, option]) => {
    const v = a[key];
    if (v === undefined || v === null || v === false) return [];
    if (v === true) return [`--${option}`];
    return [`--${option}`, Array.isArray(v) ? v.join(',') : String(v)];
  });
}

const picture = (a: JsonObject) => (a.view ? ['--render', PICTURE, '--view', String(a.view)] : []);

const TOOLS: readonly ToolSpec[] = [
  {
    name: 'vox_help',
    title: 'Manual',
    description:
      'The manual of the modelling tools. Read the topic “workflow” first, “ops” before vox_apply, “program” before vox_program.',
    props: {
      topic: {
        type: 'string',
        description: 'What about',
        enum: ['workflow', 'ops', 'program', 'views'],
      },
    },
    readOnly: true,
    argv: (a) => ['help', ...(a.topic ? [String(a.topic)] : [])],
  },
  {
    name: 'vox_new',
    title: 'New model',
    description: 'Creates a .vox file with one empty object.',
    props: {
      path: PATH,
      name: { type: 'string', description: 'Name of the object' },
      force: { type: 'boolean', description: 'Replace the file if it exists' },
    },
    required: ['path'],
    argv: (a) => ['new', String(a.path), ...options(a, { name: 'name', force: 'force' })],
  },
  {
    name: 'vox_info',
    title: 'What is in a model',
    description: 'The scene tree: objects with ids, places and bounds, groups, colours in use.',
    props: { path: PATH, json: { type: 'boolean', description: 'As JSON instead of text' } },
    required: ['path'],
    readOnly: true,
    argv: (a) => ['info', String(a.path), ...options(a, { json: 'json' })],
  },
  {
    name: 'vox_palette',
    title: 'Colours of a model',
    description: 'The colours in use with ids and voxel counts.',
    props: { path: PATH, all: { type: 'boolean', description: 'All 255, not only those in use' } },
    required: ['path'],
    readOnly: true,
    argv: (a) => ['palette', String(a.path), ...options(a, { all: 'all' })],
  },
  {
    name: 'vox_apply',
    title: 'Edit a model',
    description:
      'Runs edit steps in order and saves the file, creating it if there is none. Nothing is saved when a step fails. Steps are objects like {"op":"box","from":[0,0,0],"to":[9,0,9],"color":"#777777"}; vox_help with topic “ops” lists them all.',
    props: {
      path: PATH,
      steps: { type: 'array', description: 'The steps', items: { type: 'object' } },
      out: { type: 'string', description: 'Save to this .vox instead' },
      dry: { type: 'boolean', description: 'Try the steps without saving' },
      view: PICTURE_VIEW,
    },
    required: ['path', 'steps'],
    argv: (a) => [
      'apply',
      String(a.path),
      '--ops',
      JSON.stringify(a.steps),
      ...options(a, { out: 'out', dry: 'dry' }),
      ...picture(a),
    ],
  },
  {
    name: 'vox_program',
    title: 'Build an object from a program',
    description:
      'Runs a JavaScript program that builds voxels and puts them into the file as an object that stays editable as a program. vox_help with topic “program” lists its functions.',
    props: {
      path: PATH,
      code: { type: 'string', description: 'The program' },
      name: { type: 'string', description: 'Name of the new object' },
      object: { type: 'string', description: 'Rebuild this object (name or id) instead' },
      at: {
        type: 'array',
        description: 'Where a new object goes: x, y, z',
        items: { type: 'integer' },
        minItems: 3,
        maxItems: 3,
      },
      params: {
        type: 'object',
        description: 'Values for the parameters the program declares',
        additionalProperties: { type: 'number' },
      },
      view: PICTURE_VIEW,
    },
    required: ['path', 'code'],
    argv: (a) => [
      'program',
      String(a.path),
      '--code',
      String(a.code),
      ...options(a, { name: 'name', object: 'object', at: 'at' }),
      ...Object.entries((a.params ?? {}) as JsonObject).flatMap(([k, v]) => [
        '--param',
        `${k}=${v}`,
      ]),
      ...picture(a),
    ],
  },
  {
    name: 'vox_render',
    title: 'Look at a model',
    description: 'A picture of the scene for checking shape and colour by eye.',
    props: {
      path: PATH,
      view: { ...VIEW, description: `${VIEW.description}. Default: iso,front,right,top` },
      size: {
        type: 'integer',
        description: 'Pixels a side of one view',
        minimum: 64,
        maximum: 1024,
      },
      objects: {
        type: 'array',
        description: 'Only these objects: names or ids',
        items: { type: 'string' },
      },
      columns: { type: 'integer', description: 'Views in a row', minimum: 1, maximum: 16 },
    },
    required: ['path'],
    readOnly: true,
    argv: (a) => [
      'render',
      String(a.path),
      PICTURE,
      ...options(a, { view: 'view', size: 'size', objects: 'objects', columns: 'columns' }),
    ],
  },
  {
    name: 'vox_slice',
    title: 'Layers as text',
    description: 'Exact voxels of an object’s layers, one symbol a voxel.',
    props: {
      path: PATH,
      object: OBJECT,
      axis: { type: 'string', description: 'Across which axis', enum: ['x', 'y', 'z'] },
      at: {
        type: 'array',
        description: 'Which layers; all by default',
        items: { type: 'integer' },
      },
    },
    required: ['path'],
    readOnly: true,
    argv: (a) => [
      'slice',
      String(a.path),
      ...options(a, { object: 'object', axis: 'axis', at: 'at' }),
    ],
  },
  {
    name: 'vox_export',
    title: 'Export a mesh',
    description:
      'Writes the visible objects as a mesh: glb and gltf (groups and animations stay), obj, ply, stl, 3mf (a part per colour, for printing), or zip: a level with a glb per model, a placement map and an importer for Godot.',
    props: {
      path: PATH,
      out: { type: 'string', description: 'The file to write; its extension is the format' },
      pivot: {
        type: 'string',
        description: 'Where the origin goes',
        enum: ['bottom', 'center', 'own', 'world'],
      },
      scale: { type: 'number', description: 'Size of a voxel', exclusiveMinimum: 0 },
      axes: { type: 'string', description: 'Which way is up', enum: ['y-up', 'z-up'] },
      separate: { type: 'boolean', description: 'A file per object' },
      smooth: { type: 'boolean', description: 'A smooth surface instead of cubes' },
      colors: {
        type: 'integer',
        description: '3mf: at most so many colours',
        minimum: 0,
        maximum: 255,
      },
    },
    required: ['path', 'out'],
    argv: (a) => [
      'export',
      String(a.path),
      String(a.out),
      ...options(a, {
        pivot: 'pivot',
        scale: 'scale',
        axes: 'axes',
        separate: 'separate',
        smooth: 'smooth',
        colors: 'colors',
      }),
    ],
  },
  {
    name: 'vox_import',
    title: 'Voxelize a mesh',
    description: 'Turns a .glb, .gltf, .obj or .stl model into a new .vox file.',
    props: {
      model: { type: 'string', description: 'The mesh file' },
      out: { type: 'string', description: 'The .vox to write' },
      size: { type: 'integer', description: 'Voxels along the longest side', minimum: 4 },
      hollow: { type: 'boolean', description: 'Only the surface' },
      up: { type: 'string', description: 'Which way is up in the mesh', enum: ['auto', 'y', 'z'] },
      force: { type: 'boolean', description: 'Replace the file if it exists' },
    },
    required: ['model', 'out'],
    argv: (a) => [
      'import',
      String(a.model),
      String(a.out),
      ...options(a, { size: 'size', hollow: 'hollow', up: 'up', force: 'force' }),
    ],
  },
];

/** Arguments that are files: they must not look like options. */
const FILES = ['path', 'out', 'model'];

/** What is wrong with the arguments, or null. Ranges are left to the commands. */
function complaint(tool: ToolSpec, a: JsonObject): string | null {
  for (const name of tool.required ?? [])
    if (a[name] === undefined || a[name] === null) return `“${name}” is missing`;
  for (const [name, v] of Object.entries(a)) {
    const prop = tool.props[name];
    if (!prop) return `there is no “${name}”; it takes ${Object.keys(tool.props).join(', ')}`;
    if (v === null) continue;
    const type = Array.isArray(v) ? 'array' : typeof v;
    if (type !== (prop.type === 'integer' ? 'number' : prop.type))
      return `“${name}” must be ${prop.type}`;
    if (Array.isArray(prop.enum) && !prop.enum.includes(v))
      return `“${name}” must be one of ${prop.enum.join(', ')}`;
    if (FILES.includes(name) && /^(-|$)/.test(String(v))) return `“${name}” is not a file name`;
  }
  return null;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const text = (t: string): ToolContent => ({ type: 'text', text: t });

export type FileIo = Pick<CliIo, 'read' | 'write' | 'deflate'>;

/** Runs one tool. What went wrong is told in the answer, for the agent to correct. */
export function callTool(name: string, args: JsonObject, files: FileIo): ToolResult {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [text(`There is no tool “${name}”`)], isError: true };
  const wrong = complaint(tool, args);
  if (wrong) return { content: [text(`${name}: ${wrong}`)], isError: true };
  // A refused file is an answer like any other mistake, not a crash with a stack.
  const plainly = <T>(work: () => T): T => {
    try {
      return work();
    } catch (e) {
      throw new CliError(e instanceof Error ? e.message : String(e));
    }
  };
  const lines: string[] = [];
  const images: ToolContent[] = [];
  const code = runCli(tool.argv(args), {
    read: (path) => plainly(() => files.read(path)),
    write(path, bytes) {
      if (path === PICTURE && (args.view || name === 'vox_render'))
        images.push({ type: 'image', data: base64(bytes), mimeType: 'image/png' });
      else plainly(() => files.write(path, bytes));
    },
    ...(files.deflate ? { deflate: files.deflate } : {}),
    // Standard input carries the protocol; no command may read it.
    stdin: () => '',
    out: (t) => void lines.push(t.replace(` → ${PICTURE}`, '')),
    err: (t) => void lines.push(t),
  });
  const content = [...(lines.length ? [text(lines.join('\n'))] : []), ...images];
  return code === 0 ? { content } : { content, isError: true };
}

const toolList = () =>
  TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: {
      type: 'object',
      properties: t.props,
      ...(t.required ? { required: t.required } : {}),
      additionalProperties: false,
    },
    annotations: { readOnlyHint: t.readOnly === true, openWorldHint: false },
  }));

const INSTRUCTIONS =
  'Makes and edits voxel models as .vox files (DamnVoxel, MagicaVoxel). Read vox_help with topic “workflow” first. Work in small steps and look at the result: vox_apply and vox_program return a picture when “view” is given.';

/**
 * Answers one line of the protocol; null when there is nothing to answer. `run` runs a tool: the
 * server decides where and for how long.
 */
export async function answer(
  line: string,
  run: (name: string, args: JsonObject) => Promise<ToolResult>,
  version: string,
): Promise<string | null> {
  const reply = (id: Json, body: object) => JSON.stringify({ jsonrpc: '2.0', id, ...body });
  const error = (id: Json, code: number, message: string) =>
    reply(id, { error: { code, message } });
  let message: JsonObject;
  try {
    message = JSON.parse(line);
  } catch {
    return error(null, -32700, 'Not JSON');
  }
  if (message === null || typeof message !== 'object' || typeof message.method !== 'string')
    // An answer to a question this server never asks, or not a request at all.
    return message !== null &&
      typeof message === 'object' &&
      ('result' in message || 'error' in message)
      ? null
      : error(null, -32600, 'Not a request');
  const id = message.id;
  if (id === undefined) return null;
  const params = (message.params ?? {}) as JsonObject;
  switch (message.method) {
    case 'initialize': {
      const asked = String(params.protocolVersion);
      return reply(id, {
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'damnvoxel', title: 'DamnVoxel', version },
          instructions: INSTRUCTIONS,
        },
      });
    }
    case 'ping':
      return reply(id, { result: {} });
    case 'tools/list':
      return reply(id, { result: { tools: toolList() } });
    case 'tools/call': {
      const name = String(params.name);
      if (!TOOLS.some((t) => t.name === name)) return error(id, -32602, `Unknown tool: ${name}`);
      try {
        return reply(id, { result: await run(name, (params.arguments ?? {}) as JsonObject) });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return reply(id, { result: { content: [text(why)], isError: true } });
      }
    }
    default:
      return error(id, -32601, `Unknown method: ${message.method}`);
  }
}
