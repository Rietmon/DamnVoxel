import { describe, expect, it } from 'vitest';
import { MeasureTool, measure, measureText } from './measure-tool';
import { RecordingSink, TestContext } from './test-context';

/** A 10 × 10 floor; the test camera looks down, a pixel a voxel. */
function setup() {
  const ctx = new TestContext();
  for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) ctx.object.volume.set(x, 0, z, 1);
  return ctx;
}

const labels = (tool: MeasureTool, ctx: TestContext) => {
  const sink = new RecordingSink();
  tool.overlay(sink, ctx);
  return sink.labels;
};

describe('ruler', () => {
  it('counts both ends and measures from middle to middle', () => {
    expect(measure([0, 0, 0], [3, 0, -4])).toEqual({ size: [4, 1, 5], distance: 5 });
    expect(measureText(measure([0, 0, 0], [1, 1, 0]))).toBe('2 × 2 × 1 · 1.4');
  });

  it('measures a drag and keeps the result until Escape', () => {
    const ctx = setup();
    const tool = new MeasureTool();
    tool.handle(ctx.event('down', 1.5, 1.5), ctx);
    tool.handle(ctx.event('move', 4.5, 5.5), ctx);
    tool.handle(ctx.event('up', 4.5, 5.5), ctx);
    tool.handle(ctx.event('hover', 8.5, 8.5), ctx);
    expect(labels(tool, ctx)).toEqual(['4', '5', '4 × 1 × 5 · 5']);
    expect(ctx.lastHint).toContain('4 × 1 × 5 voxels, 5 from');
    expect(ctx.doc.history.undoDepth).toBe(0);
    expect(tool.key('Escape', ctx)).toBe(true);
    expect(labels(tool, ctx)).toEqual([]);
    expect(tool.key('Escape', ctx)).toBe(false);
  });

  it('measures between two clicks, the end following the pointer', () => {
    const ctx = setup();
    const tool = new MeasureTool();
    for (const phase of ['down', 'up'] as const) tool.handle(ctx.event(phase, 2.5, 2.5), ctx);
    expect(ctx.lastHint).toContain('click the other end');
    tool.handle(ctx.event('hover', 2.5, 6.5), ctx);
    expect(labels(tool, ctx)).toEqual(['5', '1 × 1 × 5 · 4']);
    for (const phase of ['down', 'up'] as const) tool.handle(ctx.event(phase, 2.5, 7.5), ctx);
    tool.handle(ctx.event('hover', 0.5, 0.5), ctx);
    expect(labels(tool, ctx)).toEqual(['6', '1 × 1 × 6 · 5']);
    tool.deactivate();
    expect(labels(tool, ctx)).toEqual([]);
  });
});
