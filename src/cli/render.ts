import { alpha, blue, green, red } from '../core/color';
import { FACE_NORMALS } from '../core/coords';
import type { VoxelDocument } from '../core/document';
import { meshForExport, type QuadMesh } from '../core/export-mesh';
import { isHidden, type VoxelObject, worldTransform } from '../core/scene';
import { dirToWorld, localToWorld } from '../core/transform';
import type { VoxelVolume } from '../core/volume';

/**
 * Pictures of a scene without a GPU (docs/cli.md, “render”): the visible faces as flat-lit
 * quads in an orthographic view, a voxel grid on them, outlines where the depth jumps, a
 * label and the axes in a corner. Meant for checking a model by eye, not for beauty; the
 * editor's own renderer and path tracer are for that.
 */

export interface View {
  name: string;
  /** Degrees around Y; 0 looks from +Z (the front), 90 from +X (the right). */
  yaw: number;
  /** Degrees above the horizon. */
  pitch: number;
}

const ISO_PITCH = (Math.atan(1 / Math.SQRT2) * 180) / Math.PI;

export const VIEWS: Record<string, View> = {
  iso: { name: 'iso', yaw: 45, pitch: ISO_PITCH },
  'iso-fl': { name: 'iso-fl', yaw: -45, pitch: ISO_PITCH },
  'iso-br': { name: 'iso-br', yaw: 135, pitch: ISO_PITCH },
  'iso-bl': { name: 'iso-bl', yaw: -135, pitch: ISO_PITCH },
  front: { name: 'front', yaw: 0, pitch: 0 },
  back: { name: 'back', yaw: 180, pitch: 0 },
  right: { name: 'right', yaw: 90, pitch: 0 },
  left: { name: 'left', yaw: -90, pitch: 0 },
  top: { name: 'top', yaw: 0, pitch: 90 },
  bottom: { name: 'bottom', yaw: 0, pitch: -90 },
};

/** A view by name, or “yaw:pitch” in degrees. */
export function parseView(text: string): View | null {
  const named = VIEWS[text.toLowerCase()];
  if (named) return named;
  const m = /^(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/.exec(text);
  if (!m) return null;
  return { name: text, yaw: +m[1]!, pitch: Math.max(-90, Math.min(90, +m[2]!)) };
}

export interface Image {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface RenderOptions {
  width: number;
  height: number;
  /** Lines between voxels when they are large enough to show. */
  grid?: boolean;
  /** Only these objects; every visible one by default. */
  objects?: readonly VoxelObject[];
  label?: boolean;
}

const BACKGROUND = [46, 49, 56] as const;
const SS = 2;

interface Basis {
  r: number[];
  u: number[];
  d: number[];
}

function basis(view: View): Basis {
  const y = (view.yaw * Math.PI) / 180;
  const p = (view.pitch * Math.PI) / 180;
  const d = [Math.cos(p) * Math.sin(y), Math.sin(p), Math.cos(p) * Math.cos(y)];
  const r = [Math.cos(y), 0, -Math.sin(y)];
  // u = d × r
  const u = [
    d[1]! * r[2]! - d[2]! * r[1]!,
    d[2]! * r[0]! - d[0]! * r[2]!,
    d[0]! * r[1]! - d[1]! * r[0]!,
  ];
  return { r, u, d };
}

const dot = (a: readonly number[], x: number, y: number, z: number) =>
  a[0]! * x + a[1]! * y + a[2]! * z;

/** World-space quads of the objects: 4 corners each, the object's own face and a palette id. */
interface WorldQuads {
  positions: Float32Array;
  faces: Uint8Array;
  /** World normals: a freely turned object has slanted faces. */
  normals: Float32Array;
  /** Object-space corners, for the voxel grid on the faces. */
  local: Float32Array;
  colors: Uint16Array;
  count: number;
}

function worldQuads(objects: readonly VoxelObject[]): WorldQuads {
  const meshes = new Map<VoxelVolume, QuadMesh>();
  let total = 0;
  const parts = objects.map((o) => {
    let mesh = meshes.get(o.volume);
    if (!mesh) meshes.set(o.volume, (mesh = meshForExport(o.volume)));
    total += mesh.count;
    return { o, mesh };
  });
  const positions = new Float32Array(total * 12);
  const faces = new Uint8Array(total);
  const normals = new Float32Array(total * 3);
  const local = new Float32Array(total * 12);
  const colors = new Uint16Array(total);
  let q = 0;
  for (const { o, mesh } of parts) {
    const t = worldTransform(o);
    for (let i = 0; i < mesh.count; i++, q++) {
      for (let c = 0; c < 4; c++) {
        const s = (i * 4 + c) * 3;
        const w = localToWorld(
          t,
          mesh.positions[s]!,
          mesh.positions[s + 1]!,
          mesh.positions[s + 2]!,
        );
        positions.set(w, (q * 4 + c) * 3);
        for (let a = 0; a < 3; a++) local[(q * 4 + c) * 3 + a] = mesh.positions[s + a]!;
      }
      faces[q] = mesh.faces[i]!;
      normals.set(dirToWorld(t, ...FACE_NORMALS[mesh.faces[i]!]!), q * 3);
      colors[q] = mesh.colors[i]!;
    }
  }
  return { positions, faces, normals, local, colors, count: total };
}

/** One view of the scene. */
export function renderView(doc: VoxelDocument, view: View, o: RenderOptions): Image {
  const objects = (o.objects ?? doc.scene.objects()).filter((obj) => !isHidden(obj));
  const quads = worldQuads(objects);
  const W = o.width * SS;
  const H = o.height * SS;
  const { r, u, d } = basis(view);

  // Fit the projected corners into the picture, with a margin.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const P = quads.positions;
  for (let i = 0; i < quads.count * 4; i++) {
    const x = dot(r, P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!);
    const y = dot(u, P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const margin = 0.08;
  const scale =
    quads.count === 0
      ? 1
      : Math.min(
          (W * (1 - 2 * margin)) / Math.max(1, maxX - minX),
          (H * (1 - 2 * margin)) / Math.max(1, maxY - minY),
        );
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const sx = (x: number) => W / 2 + (x - cx) * scale;
  const sy = (y: number) => H / 2 - (y - cy) * scale;

  const depth = new Float32Array(W * H).fill(-Infinity);
  const color = new Float32Array(W * H * 3);
  for (let i = 0; i < W * H; i++) color.set(BACKGROUND, i * 3);

  // Light from the upper left of the viewer, a little in front.
  const L = [-0.45 * r[0]! + 0.55 * d[0]!, 0.8, -0.45 * r[2]! + 0.55 * d[2]!];
  const ll = Math.hypot(L[0]!, L[1]!, L[2]!);
  const light = L.map((v) => v / ll);
  const grid = (o.grid ?? true) && scale >= 6 * SS;
  const lineW = Math.max(0.6, scale * 0.035) / scale;
  const pal = doc.palette;

  const sxs = new Float64Array(4);
  const sys = new Float64Array(4);
  const dz = new Float64Array(4);
  for (let q = 0; q < quads.count; q++) {
    const n = [
      quads.normals[q * 3]!,
      quads.normals[q * 3 + 1]!,
      quads.normals[q * 3 + 2]!,
    ] as const;
    const facing = dot(d, n[0], n[1], n[2]);
    if (facing <= 1e-6) continue;
    const id = quads.colors[q]!;
    const c = pal.has(id) ? pal.color(id) : 0xffff00ff;
    const shade = 0.5 + 0.5 * Math.max(0, n[0] * light[0]! + n[1] * light[1]! + n[2] * light[2]!);
    // Glass shows a little lighter so it reads as different.
    const glassy = alpha(c) < 255 ? 1.1 : 1;
    const base = [red(c) * shade * glassy, green(c) * shade * glassy, blue(c) * shade * glassy];
    // The two axes the face lies along.
    const axis = quads.faces[q]! >> 1;
    const along = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
    for (let k = 0; k < 4; k++) {
      const s = (q * 4 + k) * 3;
      sxs[k] = sx(dot(r, P[s]!, P[s + 1]!, P[s + 2]!));
      sys[k] = sy(dot(u, P[s]!, P[s + 1]!, P[s + 2]!));
      dz[k] = dot(d, P[s]!, P[s + 1]!, P[s + 2]!);
    }
    for (const [i0, i1, i2] of [
      [0, 1, 2],
      [0, 2, 3],
    ] as const) {
      const x0 = sxs[i0]!;
      const y0 = sys[i0]!;
      const x1 = sxs[i1]!;
      const y1 = sys[i1]!;
      const x2 = sxs[i2]!;
      const y2 = sys[i2]!;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue;
      const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const bx1 = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const by1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let py = by0; py <= by1; py++)
        for (let px = bx0; px <= bx1; px++) {
          const fx = px + 0.5;
          const fy = py + 0.5;
          let w0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) / area;
          let w1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) / area;
          let w2 = 1 - w0 - w1;
          const eps = -1e-7;
          if (w0 < eps || w1 < eps || w2 < eps) continue;
          w0 = Math.max(0, w0);
          w1 = Math.max(0, w1);
          w2 = Math.max(0, w2);
          const z = w0 * dz[i0]! + w1 * dz[i1]! + w2 * dz[i2]!;
          const pi = py * W + px;
          if (z <= depth[pi]! + 1e-5) continue;
          depth[pi] = z;
          let k = 1;
          if (grid) {
            for (const ax of along) {
              const s0 = (q * 4 + i0) * 3 + ax;
              const s1 = (q * 4 + i1) * 3 + ax;
              const s2 = (q * 4 + i2) * 3 + ax;
              const v = w0 * quads.local[s0]! + w1 * quads.local[s1]! + w2 * quads.local[s2]!;
              const f = v - Math.floor(v);
              if (Math.min(f, 1 - f) < lineW) k = 0.8;
            }
          }
          color[pi * 3] = base[0]! * k;
          color[pi * 3 + 1] = base[1]! * k;
          color[pi * 3 + 2] = base[2]! * k;
        }
    }
  }

  // Farther surfaces a little darker, so openings read as openings.
  let near = -Infinity;
  let far = Infinity;
  for (const z of depth)
    if (z !== -Infinity) {
      if (z > near) near = z;
      if (z < far) far = z;
    }
  const span = Math.max(1, near - far);
  // Outlines where the surface jumps in depth or meets the background.
  const jump = 0.75;
  const out = new Float32Array(color);
  for (let i = 0; i < W * H; i++) {
    const z = depth[i]!;
    if (z === -Infinity) continue;
    const k = 1 - 0.3 * ((near - z) / span);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = color[i * 3 + c]! * k;
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const z = depth[i]!;
      if (z === -Infinity) continue;
      let edge = false;
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const nz = depth[ny * W + nx]!;
        if (nz === -Infinity || nz - z > jump) edge = true;
      }
      if (edge) for (let c = 0; c < 3; c++) out[i * 3 + c] = out[i * 3 + c]! * 0.45;
    }

  // Down to the asked size: the mean of each SS × SS block.
  const img = new Uint8Array(o.width * o.height * 4);
  for (let y = 0; y < o.height; y++)
    for (let x = 0; x < o.width; x++) {
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let j = 0; j < SS; j++)
        for (let i = 0; i < SS; i++) {
          const s = ((y * SS + j) * W + x * SS + i) * 3;
          rr += out[s]!;
          gg += out[s + 1]!;
          bb += out[s + 2]!;
        }
      const p = (y * o.width + x) * 4;
      img[p] = Math.min(255, Math.round(rr / (SS * SS)));
      img[p + 1] = Math.min(255, Math.round(gg / (SS * SS)));
      img[p + 2] = Math.min(255, Math.round(bb / (SS * SS)));
      img[p + 3] = 255;
    }
  const image = { width: o.width, height: o.height, rgba: img };
  drawAxes(image, { r, u });
  if (o.label ?? true)
    drawText(
      image,
      quads.count === 0 ? `${view.name} - empty` : view.name,
      6,
      6,
      2,
      [235, 235, 235],
    );
  return image;
}

/** Several views side by side, in rows of up to `columns`. */
export function renderSheet(
  doc: VoxelDocument,
  views: readonly View[],
  o: RenderOptions & { columns?: number },
): Image {
  const cols = Math.max(1, Math.min(views.length, o.columns ?? Math.ceil(Math.sqrt(views.length))));
  const rows = Math.ceil(views.length / cols);
  const width = cols * o.width;
  const height = rows * o.height;
  const rgba = new Uint8Array(width * height * 4);
  views.forEach((view, k) => {
    const tile = renderView(doc, view, o);
    const ox = (k % cols) * o.width;
    const oy = Math.floor(k / cols) * o.height;
    for (let y = 0; y < o.height; y++)
      rgba.set(
        tile.rgba.subarray(y * o.width * 4, (y + 1) * o.width * 4),
        ((oy + y) * width + ox) * 4,
      );
  });
  // Thin lines between tiles.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if ((x % o.width === 0 && x > 0) || (y % o.height === 0 && y > 0))
        rgba.set([20, 21, 24, 255], (y * width + x) * 4);
  return { width, height, rgba };
}

function plot(img: Image, x: number, y: number, c: readonly number[]): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  img.rgba.set([c[0]!, c[1]!, c[2]!, 255], (y * img.width + x) * 4);
}

function line(
  img: Image,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  c: readonly number[],
): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / n);
    const y = Math.round(y0 + ((y1 - y0) * i) / n);
    plot(img, x, y, c);
    plot(img, x + 1, y, c);
  }
}

/** X red, Y green, Z blue, from the lower left corner; an axis pointing at the viewer is a dot. */
function drawAxes(img: Image, b: { r: number[]; u: number[] }): void {
  const len = 22;
  const ox = 34;
  const oy = img.height - 34;
  const axes: [number, readonly number[], string][] = [
    [0, [230, 80, 80], 'X'],
    [1, [110, 210, 100], 'Y'],
    [2, [90, 150, 255], 'Z'],
  ];
  for (const [k, c, name] of axes) {
    const dx = b.r[k]! * len;
    const dy = -b.u[k]! * len;
    if (Math.hypot(dx, dy) < 3) {
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) plot(img, ox + i, oy + j, c);
      continue;
    }
    line(img, ox, oy, Math.round(ox + dx), Math.round(oy + dy), c);
    const lx = Math.round(ox + dx * 1.35) - 3;
    const ly = Math.round(oy + dy * 1.35) - 5;
    drawText(img, name, lx, ly, 2, c);
  }
}

// A 3 × 5 pixel font, enough for view names and numbers.
/** Rows of 3 pixels, top to bottom. */
const GLYPHS: Record<string, string> = {
  '0': '### #.# #.# #.# ###',
  '1': '.#. ##. .#. .#. ###',
  '2': '##. ..# .#. #.. ###',
  '3': '##. ..# .#. ..# ##.',
  '4': '#.# #.# ### ..# ..#',
  '5': '### #.. ##. ..# ##.',
  '6': '.## #.. ### #.# ###',
  '7': '### ..# .#. .#. .#.',
  '8': '### #.# ### #.# ###',
  '9': '### #.# ### ..# ##.',
  A: '.#. #.# ### #.# #.#',
  B: '##. #.# ##. #.# ##.',
  C: '.## #.. #.. #.. .##',
  D: '##. #.# #.# #.# ##.',
  E: '### #.. ##. #.. ###',
  F: '### #.. ##. #.. #..',
  G: '.## #.. #.# #.# .##',
  H: '#.# #.# ### #.# #.#',
  I: '### .#. .#. .#. ###',
  J: '..# ..# ..# #.# .#.',
  K: '#.# #.# ##. #.# #.#',
  L: '#.. #.. #.. #.. ###',
  M: '#.# ### ### #.# #.#',
  N: '##. #.# #.# #.# #.#',
  O: '.#. #.# #.# #.# .#.',
  P: '##. #.# ##. #.. #..',
  Q: '.#. #.# #.# ##. .##',
  R: '##. #.# ##. #.# #.#',
  S: '.## #.. .#. ..# ##.',
  T: '### .#. .#. .#. .#.',
  U: '#.# #.# #.# #.# ###',
  V: '#.# #.# #.# #.# .#.',
  W: '#.# #.# ### ### #.#',
  X: '#.# #.# .#. #.# #.#',
  Y: '#.# #.# .#. .#. .#.',
  Z: '### ..# .#. #.. ###',
  '-': '... ... ### ... ...',
  ':': '... .#. ... .#. ...',
  '.': '... ... ... ... .#.',
};

/** Text in the 3 × 5 font with a dark shadow; unknown characters are blank. */
export function drawText(
  img: Image,
  text: string,
  x: number,
  y: number,
  size: number,
  c: readonly number[],
): void {
  const draw = (ox: number, oy: number, col: readonly number[]) => {
    let cx = ox;
    for (const ch of text.toUpperCase()) {
      const g = (GLYPHS[ch] ?? '').replaceAll(' ', '');
      for (let j = 0; j < 5; j++)
        for (let i = 0; i < 3; i++)
          if (g[j * 3 + i] === '#')
            for (let b = 0; b < size; b++)
              for (let a = 0; a < size; a++) plot(img, cx + i * size + a, oy + j * size + b, col);
      cx += 4 * size;
    }
  };
  draw(x + 1, y + 1, [10, 10, 12]);
  draw(x, y, c);
}
