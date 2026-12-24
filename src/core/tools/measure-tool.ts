import { worldTransform } from '../scene';
import { localToWorld } from '../transform';
import { brushTarget } from './brush';
import type { OverlaySink, Tool, ToolContext, ToolEvent, ToolHit, Vec3 } from './tool';

const LINE = [1, 1, 1, 0.9];
const LEGS = [
  [1, 0.42, 0.44, 1],
  [0.4, 0.8, 0.45, 1],
  [0.4, 0.62, 1, 1],
];

/** Both end voxels count: from a voxel to its neighbour is 2 voxels, and 1 from middle to middle. */
export interface Measure {
  size: Vec3;
  distance: number;
}

export function measure(a: Readonly<Vec3>, b: Readonly<Vec3>): Measure {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  return {
    size: d.map((v) => Math.abs(v) + 1) as Vec3,
    distance: Math.hypot(d[0]!, d[1]!, d[2]!),
  };
}

export function measureText({ size, distance }: Measure): string {
  return `${size.join(' × ')} · ${Number(distance.toFixed(1))}`;
}

/**
 * The ruler: from voxel to voxel, by a drag or by two clicks. The result stays in the view until
 * the next measurement, Escape or another tool.
 */
export class MeasureTool implements Tool {
  readonly id = 'measure';
  readonly cursor = 'crosshair';
  private a: Vec3 | null = null;
  private b: Vec3 | null = null;
  /** Drag: the button is down. Second: the first click is done, the other end follows. */
  private state: 'idle' | 'drag' | 'second' = 'idle';
  private hover: ToolHit | null = null;

  handle(e: ToolEvent, ctx: ToolContext): void {
    const hit = Number.isFinite(e.x) ? ctx.pick(ctx.rayAt(e.x, e.y)) : null;
    // Over the floor the free cell on it counts, as for a brush that adds.
    const cell = hit ? brushTarget(hit, hit.onPlane ? 'add' : 'paint') : null;
    this.hover = hit && !hit.onPlane ? hit : null;
    switch (e.phase) {
      case 'hover':
        if (this.state === 'second') this.b = cell ?? this.b;
        break;
      case 'down':
        if (this.state === 'second') {
          this.b = cell ?? this.b;
          this.state = 'idle';
        } else if (cell) {
          this.a = cell;
          this.b = cell;
          this.state = 'drag';
        } else this.clear();
        break;
      case 'move':
        if (this.state !== 'idle') this.b = cell ?? this.b;
        break;
      case 'up':
        // Let go where it was pressed: a click, the other end comes with the next one.
        if (this.state === 'drag')
          this.state = this.a?.every((v, i) => v === this.b![i]) ? 'second' : 'idle';
        break;
      case 'cancel':
        this.clear();
        break;
    }
    this.tell(ctx);
    ctx.requestRender();
  }

  key(code: string, ctx: ToolContext): boolean {
    if (code !== 'Escape' || !this.a) return false;
    this.clear();
    this.tell(ctx);
    ctx.requestRender();
    return true;
  }

  overlay(sink: OverlaySink, ctx: ToolContext): void {
    const { a, b, hover } = this;
    const object = ctx.object;
    if (!object) return;
    if (hover && this.state !== 'drag')
      sink.faceOutline(object, hover.x, hover.y, hover.z, hover.face, [1, 0.62, 0.26, 1]);
    if (!a || !b) return;
    const lo = a.map((v, i) => Math.min(v, b[i]!)) as Vec3;
    const hi = a.map((v, i) => Math.max(v, b[i]!)) as Vec3;
    sink.cellBox(object, lo, hi, [1, 1, 1, 0.35], 1);
    const t = worldTransform(object);
    const world = (c: readonly number[]) => localToWorld(t, c[0]! + 0.5, c[1]! + 0.5, c[2]! + 0.5);
    // Along the floor first, then up: the legs lie where a person would walk them.
    const from = [...a];
    const { size } = measure(a, b);
    for (const axis of [0, 2, 1] as const) {
      if (a[axis] === b[axis]) continue;
      const to = [...from];
      to[axis] = b[axis];
      sink.line(world(from), world(to), LEGS[axis]!, 2, true);
      const mid = from.map((v, i) => (v + to[i]!) / 2);
      sink.label(world(mid), String(size[axis]), axis);
      from[axis] = b[axis];
    }
    sink.line(world(a), world(b), LINE, 2, true);
    sink.label(world(b), measureText(measure(a, b)));
  }

  deactivate(): void {
    this.clear();
    this.hover = null;
  }

  private clear(): void {
    this.a = null;
    this.b = null;
    this.state = 'idle';
  }

  private tell(ctx: ToolContext): void {
    const { a, b } = this;
    if (!a || !b) {
      ctx.hint('Ruler: drag from voxel to voxel, or click both');
      return;
    }
    const m = measure(a, b);
    const next = this.state === 'second' ? ' · click the other end' : '';
    ctx.hint(
      `Ruler: ${m.size.join(' × ')} voxels, ${Number(m.distance.toFixed(2))} from middle to middle${next}`,
    );
  }
}
