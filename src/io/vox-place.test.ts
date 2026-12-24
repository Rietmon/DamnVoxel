import { describe, expect, it } from 'vitest';
import { AnimationSettingsCommand, addClip, KeyCommand, showFrame } from '../core/animation';
import { VoxelDocument } from '../core/document';
import { quarterTurn } from '../core/orientation';
import { pivotOf, worldPivot } from '../core/pivot';
import { type SceneNode, worldTransform } from '../core/scene';
import { groupNodes, turnNodes } from '../core/scene-edit';
import { localToWorld } from '../core/transform';
import { axisTurn, multiplyQuat } from '../core/turn';
import { parseVoxFile, writeVoxFile } from '../formats/vox-chunks';
import { readVox } from './vox-read';
import { writeVox } from './vox-write';

/** An arm: 2 × 7 × 3 voxels, with one of another colour to tell its ends apart. */
function arm() {
  const doc = VoxelDocument.createEmpty();
  const o = doc.scene.objects()[0]!;
  for (let x = 0; x < 2; x++)
    for (let y = 0; y < 7; y++) for (let z = 0; z < 3; z++) o.volume.set(x, y, z, 4);
  o.volume.set(1, 6, 2, 9);
  o.transform = { x: 5, y: 2, z: -8, orientation: quarterTurn(1) };
  return { doc, o };
}

/** Where the marked voxel's middle is in the world. */
function mark(doc: VoxelDocument): [number, number, number] {
  const o = doc.scene.objects()[0]!;
  let at: [number, number, number] = [0, 0, 0];
  const b = o.volume.getBounds()!;
  for (let x = b.minX; x <= b.maxX; x++)
    for (let y = b.minY; y <= b.maxY; y++)
      for (let z = b.minZ; z <= b.maxZ; z++) if (o.volume.get(x, y, z) === 9) at = [x, y, z];
  return localToWorld(worldTransform(o), at[0] + 0.5, at[1] + 0.5, at[2] + 0.5);
}

const near = (a: readonly number[], b: readonly number[], digits = 4) =>
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i]!, digits);
  });

describe('free turns in .vox', () => {
  it('come back where they were, inside a turned group too', () => {
    const { doc, o } = arm();
    o.pivot = [1, 7, 1.5];
    turnNodes(doc, [o], multiplyQuat(axisTurn(0, 33), axisTurn(2, -71)), worldPivot(o), 'Turn');
    const group = groupNodes(doc, [o], 'Body')!;
    turnNodes(doc, [group], axisTurn(1, 20), [1, 2, 3], 'Turn');
    const back = readVox(writeVox(doc));
    near(mark(back), mark(doc));
    near(worldPivot(back.scene.objects()[0]!), worldPivot(o));
    near(worldPivot(back.scene.root.children[0]!), worldPivot(group));
    // And a second time the file says the same.
    near(mark(readVox(writeVox(back))), mark(doc));
  });

  it('keep a move made in MagicaVoxel and give way to a turn made there', () => {
    const { doc, o } = arm();
    turnNodes(doc, [o], axisTurn(1, 30), worldPivot(o), 'Turn');
    const file = parseVoxFile(writeVox(doc));
    const trn = file.chunks.find(
      (c) => c.id === 'nTRN' && 'attrs' in c && c.attrs.has('_vx_place'),
    );
    if (trn?.id !== 'nTRN' || 'raw' in trn) throw new Error('no transform');
    const frame = trn.frames[0]!;
    const [x, y, z] = frame.get('_t')!.split(' ').map(Number) as [number, number, number];
    frame.set('_t', `${x + 10} ${y} ${z}`);
    const before = mark(doc);
    near(mark(readVox(writeVoxFile(file))), [before[0] + 10, before[1], before[2]]);
    frame.set('_r', '4');
    expect(readVox(writeVoxFile(file)).scene.objects()[0]!.transform.turn).toBeUndefined();
  });

  it('keep every key of an animation, the smooth way between and the named clips', () => {
    const { doc, o } = arm();
    doc.history.execute(new KeyCommand(o, 0, 'place', true, 0));
    showFrame(doc, 8);
    doc.history.execute(new KeyCommand(o, 8, 'place', true, 0));
    turnNodes(doc, [o], axisTurn(0, 50), worldPivot(o), 'Turn');
    doc.history.execute(new AnimationSettingsCommand(doc, { smooth: true, end: 8, fps: 12 }));
    addClip(doc, 'Wave');
    const back = readVox(writeVox(doc));
    expect(back.animation).toMatchObject({
      smooth: true,
      end: 8,
      fps: 12,
      clip: 0,
      clips: [{ name: 'Wave', start: 0, end: 8, loop: true }],
    });
    for (const f of [0, 3, 8]) {
      showFrame(doc, f);
      showFrame(back, f);
      near(mark(back), mark(doc));
    }
  });

  it('add nothing to a file that has none of this', () => {
    const { doc } = arm();
    const file = parseVoxFile(writeVox(doc));
    const keys = file.chunks.flatMap((c) =>
      c.id === 'nTRN' && 'attrs' in c ? [...c.attrs.keys()] : [],
    );
    expect(keys.filter((k) => k.startsWith('_vx'))).toEqual([]);
  });
});

describe('pivots', () => {
  it('default to the middle MagicaVoxel uses', () => {
    const { doc } = arm();
    const back = readVox(writeVox(doc));
    const o: SceneNode = back.scene.objects()[0]!;
    near(worldPivot(o), worldPivot(doc.scene.objects()[0]!));
    expect(pivotOf(o).every(Number.isInteger)).toBe(true);
  });
});
