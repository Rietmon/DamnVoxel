import { describe, expect, it } from 'vitest';
import { packRgba } from '../color';
import { FACE_POS_X, FACE_POS_Y } from '../coords';
import { VoxelDocument } from '../document';
import { clickRegion, similarColors } from './select-regions';

function setup() {
  const doc = VoxelDocument.createEmpty();
  return { doc, object: doc.scene.objects()[0]!, volume: doc.scene.objects()[0]!.volume };
}

describe('the wand over steps', () => {
  /** Columns along x with these heights, 3 wide in z. */
  function columns(heights: number[]) {
    const s = setup();
    heights.forEach((h, x) => {
      for (let y = 0; y < h; y++) for (let z = 0; z < 3; z++) s.volume.set(x, y, z, 1);
    });
    return s.object;
  }
  const tops = (heights: number[], from: number, step: number) => {
    const region = clickRegion(columns(heights), from, heights[from]! - 1, 1, FACE_POS_Y, {
      mode: 'face',
      step,
    });
    return heights.map((h, x) => (region.has(x, h - 1, 1) ? 1 : 0)).join('');
  };

  it('stays on a flat face without steps', () => {
    expect(tops([2, 2, 3, 3, 1], 0, 0)).toBe('11000');
  });

  it('climbs and descends steps no higher than asked', () => {
    expect(tops([1, 2, 3, 4, 3, 2], 0, 1)).toBe('111111');
    expect(tops([1, 2, 3, 6, 6, 7], 0, 1)).toBe('111000');
    expect(tops([1, 2, 3, 6, 6, 7], 5, 1)).toBe('000111');
    expect(tops([1, 2, 3, 6, 6, 7], 0, 3)).toBe('111111');
    expect(tops([1, 2, 3, 6, 6, 7], 5, 3)).toBe('111111');
  });

  it('takes the surface only, not the walls between steps', () => {
    const region = clickRegion(columns([1, 4]), 0, 0, 1, FACE_POS_Y, { mode: 'face', step: 4 });
    expect(region.count).toBe(6);
  });

  it('does not climb where there is a ceiling, and works on side faces', () => {
    const object = columns([1, 3]);
    object.volume.set(0, 2, 1, 1);
    for (const z of [0, 2]) object.volume.set(0, 2, z, 1);
    const region = clickRegion(object, 0, 0, 1, FACE_POS_Y, { mode: 'face', step: 4 });
    expect(region.count).toBe(3);
    expect(clickRegion(object, 1, 2, 1, FACE_POS_X, { mode: 'face', step: 1 }).count).toBe(9);
  });
});

describe('the wand by similar colour', () => {
  it('takes shades within the tolerance', () => {
    const { doc, object, volume } = setup();
    const palette = doc.palette;
    const greys = [100, 110, 125, 220];
    greys.forEach((g, i) => {
      palette.setEntry(i + 1, { ...palette.entry(i + 1), color: packRgba(g, g, g) });
      volume.set(i, 0, 0, i + 1);
    });
    const count = (tolerance: number) =>
      clickRegion(object, 0, 0, 0, FACE_POS_Y, {
        mode: 'color',
        colors: similarColors(palette, 1, tolerance),
      }).count;
    expect(count(0)).toBe(1);
    expect(count(5)).toBe(2);
    expect(count(12)).toBe(3);
    expect(count(100)).toBe(4);
  });
});
