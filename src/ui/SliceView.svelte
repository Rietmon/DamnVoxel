<script lang="ts">
  import { onMount } from 'svelte';
  import type { Editor } from '../app/editor';
  import {
    cellToSheet,
    drawLayer,
    SheetStroke,
    type SliceAxis,
    sheetAxes,
    sheetToCell,
  } from '../app/slice-views';
  import type { Vec3i } from '../core/coords';
  import { isHidden, isLocked } from '../core/scene';
  import { effectiveAction } from '../core/tools/tool';
  import NumberField from './NumberField.svelte';

  interface Props {
    editor: Editor;
    axis: SliceAxis;
    title: string;
    point: Vec3i;
    /** A press puts the other two layers here instead of drawing. */
    aim: boolean;
    onPoint: (point: Vec3i) => void;
    /** Changes when the view should show the whole object again. */
    fitKey: string;
  }
  const { editor, axis, title, point, aim, onPoint, fitKey }: Props = $props();

  const AXIS_CSS = ['#e64d52', '#5cb86b', '#458ff5'];
  let canvas = $state<HTMLCanvasElement>();
  /** The middle of the view, in cells of the sheet, and pixels per cell. */
  let mid: [number, number] = [0, 0];
  let scale = 12;
  let hover = $state.raw<[number, number] | null>(null);
  const hoverCell = $derived(hover ? sheetToCell(axis, hover[0], hover[1], point[axis]) : null);
  let stroke: SheetStroke | null = null;
  const pointers = new Map<number, { x: number; y: number }>();
  let panning = false;
  let fitted = '';

  function step(by: number): void {
    const next: Vec3i = [...point];
    next[axis] += by;
    onPoint(next);
  }

  function showAll(w: number, h: number): void {
    const b = editor.activeObject.get()?.volume.getBounds();
    const lo = cellToSheet(axis, b ? [b.minX, b.minY, b.minZ] : [-8, 0, -8]);
    const hi = cellToSheet(axis, b ? [b.maxX, b.maxY, b.maxZ] : [7, 15, 7]);
    const span = [0, 1].map((i) => Math.abs(hi[i]! - lo[i]!) + 1);
    mid = [(lo[0] + hi[0] + 1) / 2, (lo[1] + hi[1] + 1) / 2];
    const room = Math.min(w / (span[0]! + 2), h / (span[1]! + 2));
    // Whole pixels a voxel look even; a big model needs every bit of the room.
    scale = Math.max(0.5, Math.min(32, room > 4 ? Math.floor(room) : room));
  }

  const sheet = document.createElement('canvas');
  let shown = '';

  /** Draws when something in the picture changed. Voxels are not reactive, hence the check. */
  function draw(): void {
    const object = editor.activeObject.get();
    if (!canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    if (fitted !== fitKey) {
      fitted = fitKey;
      showAll(w, h);
    }
    const dpr = devicePixelRatio || 1;
    const key = [
      w, h, dpr, mid, scale, hover, point, object?.id, object?.volume.revision,
      editor.paletteVersion.get(), editor.tools.settings.brushSize, editor.scheme.get(),
    ].join('|');
    if (key === shown) return;
    shown = key;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const left = mid[0] - w / 2 / scale;
    const top = mid[1] - h / 2 / scale;
    const u0 = Math.floor(left);
    const v0 = Math.floor(top);
    const cols = Math.ceil(left + w / scale) - u0;
    const rows = Math.ceil(top + h / scale) - v0;
    const x = (u: number) => (u - left) * scale;
    const y = (v: number) => (v - top) * scale;
    if (object) {
      const image = new ImageData(cols, rows);
      const palette = editor.doc.palette;
      drawLayer(new Uint32Array(image.data.buffer), cols, rows, u0, v0, axis, point[axis], object.volume, (id) =>
        palette.color(id),
      );
      sheet.width = cols;
      sheet.height = rows;
      sheet.getContext('2d')!.putImageData(image, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(sheet, x(u0), y(v0), cols * scale, rows * scale);
    }
    if (scale >= 7) {
      g.beginPath();
      for (let u = u0; u <= u0 + cols; u++) {
        g.moveTo(x(u), 0);
        g.lineTo(x(u), h);
      }
      for (let v = v0; v <= v0 + rows; v++) {
        g.moveTo(0, y(v));
        g.lineTo(w, y(v));
      }
      g.strokeStyle = 'rgb(128 134 148 / 22%)';
      g.lineWidth = 1;
      g.stroke();
    }
    // Where the other two views cut.
    const [pu, pv] = cellToSheet(axis, point);
    const [across, down] = sheetAxes(axis);
    g.globalAlpha = 0.75;
    g.lineWidth = 1.5;
    for (const [color, line] of [
      [AXIS_CSS[across]!, [x(pu + 0.5), 0, x(pu + 0.5), h]],
      [AXIS_CSS[down]!, [0, y(pv + 0.5), w, y(pv + 0.5)]],
    ] as const) {
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(line[0]!, line[1]!);
      g.lineTo(line[2]!, line[3]!);
      g.stroke();
    }
    g.globalAlpha = 1;
    if (hover && !aim) {
      const size = editor.tools.settings.brushSize;
      const back = Math.floor((size - 1) / 2);
      g.strokeStyle = '#ff9f43';
      g.strokeRect(x(hover[0] - back), y(hover[1] - back), size * scale, size * scale);
    }
  }

  onMount(() => {
    let handle = requestAnimationFrame(function tick() {
      draw();
      handle = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(handle);
      stroke?.end();
    };
  });

  function place(e: { clientX: number; clientY: number }): [number, number] {
    const r = canvas!.getBoundingClientRect();
    return [
      mid[0] + (e.clientX - r.left - r.width / 2) / scale,
      mid[1] + (e.clientY - r.top - r.height / 2) / scale,
    ];
  }
  const cellAt = (e: PointerEvent): [number, number] => {
    const [u, v] = place(e);
    return [Math.floor(u), Math.floor(v)];
  };

  function zoom(e: { clientX: number; clientY: number }, by: number): void {
    const under = place(e);
    scale = Math.max(0.5, Math.min(64, scale * by));
    const now = place(e);
    mid = [mid[0] + under[0] - now[0], mid[1] + under[1] - now[1]];
  }

  function down(e: PointerEvent): void {
    canvas!.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size > 1 || e.button !== 0) {
      // A second finger: the first one was not drawing after all.
      stroke?.end(false);
      stroke = null;
      panning = true;
      return;
    }
    const at = cellAt(e);
    hover = at;
    const cell = sheetToCell(axis, at[0], at[1], point[axis]);
    if (aim || e.ctrlKey || e.metaKey) {
      onPoint(cell);
      return;
    }
    const object = editor.activeObject.get();
    if (e.altKey) {
      const id = object?.volume.get(...cell);
      if (id) editor.tools.setColor(id);
      return;
    }
    if (!object || isLocked(object) || isHidden(object)) {
      editor.toast(object ? 'The object is locked or hidden' : 'No object to edit');
      return;
    }
    const action = effectiveAction(editor.tools.settings.action, e.shiftKey);
    stroke = new SheetStroke(editor.tools, object, axis, point[axis], action);
    stroke.to(...at);
  }

  function move(e: PointerEvent): void {
    const last = pointers.get(e.pointerId);
    hover = e.pointerType === 'touch' ? null : cellAt(e);
    if (!last) return;
    if (panning) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
      const share = pointers.size;
      mid = [mid[0] - (e.clientX - last.x) / scale / share, mid[1] - (e.clientY - last.y) / scale / share];
      if (other) {
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (before > 8)
          zoom({ clientX: (e.clientX + other.x) / 2, clientY: (e.clientY + other.y) / 2 }, after / before);
      }
    } else if (stroke) stroke.to(...cellAt(e));
    else if (aim || e.ctrlKey || e.metaKey) onPoint(sheetToCell(axis, ...cellAt(e), point[axis]));
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function up(e: PointerEvent): void {
    pointers.delete(e.pointerId);
    stroke?.end(e.type === 'pointerup');
    stroke = null;
    if (pointers.size === 0) panning = false;
  }

  function wheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoom(e, Math.exp(-e.deltaY * 0.002));
    else if (e.deltaY !== 0) step(e.deltaY < 0 ? 1 : -1);
  }
  $effect(() => {
    const el = canvas;
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => el?.removeEventListener('wheel', wheel);
  });
</script>

<section class="slice" aria-label={title}>
  <header>
    <b>{title}</b>
    <button type="button" class="btn icon" aria-label="One layer down" data-tip="One layer back · wheel" onclick={() => step(-1)}>−</button>
    <span class="at" style:color={AXIS_CSS[axis]}>
      {'XYZ'[axis]}<NumberField label="{title}: layer" value={point[axis]} onChange={(v) => step(Math.round(v) - point[axis])} />
    </span>
    <button type="button" class="btn icon" aria-label="One layer up" data-tip="One layer nearer · wheel" onclick={() => step(1)}>+</button>
    <span class="cell">{hoverCell?.join(' ') ?? ''}</span>
  </header>
  <canvas
    bind:this={canvas}
    class:aim
    aria-label="{title}: draw on the layer"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onpointerleave={() => (hover = null)}
    oncontextmenu={(e) => e.preventDefault()}
  ></canvas>
</section>

<style>
  .slice {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
  }
  header {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 32px;
    padding: 0 8px;
    font-size: 12px;
  }
  b {
    min-width: 40px;
    font-weight: 600;
  }
  .at {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 68px;
    font-family: var(--mono);
  }
  .cell {
    overflow: hidden;
    color: var(--text-faint);
    font-family: var(--mono);
    white-space: nowrap;
  }
  canvas {
    flex: 1;
    width: 100%;
    min-height: 0;
    cursor: crosshair;
    touch-action: none;
  }
  canvas.aim {
    cursor: move;
  }
</style>
