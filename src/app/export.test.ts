import { describe, expect, it } from 'vitest';
import { AnimationSettingsCommand, addClip, KeyCommand, showFrame } from '../core/animation';
import { VoxelDocument } from '../core/document';
import { quarterTurn, reflection } from '../core/orientation';
import { worldTransform } from '../core/scene';
import {
  groupNodes,
  linkedCopiesOf,
  orientNodes,
  setTurn,
  TransformCommand,
  turnNodes,
} from '../core/scene-edit';
import { localToWorld } from '../core/transform';
import { axisTurn } from '../core/turn';
import { readMesh } from '../formats/mesh-import';
import { DEFAULT_EXPORT, type ExportSettings, exportMeshes, fileBase, vetExport } from './export';

function scene() {
  const doc = VoxelDocument.createEmpty();
  const a = doc.scene.objects()[0]!;
  a.name = 'House';
  for (let x = 0; x < 4; x++) for (let y = 0; y < 2; y++) a.volume.set(x, y, 0, 1);
  const b = doc.scene.createObject('Tree');
  doc.scene.attach(b, doc.scene.root);
  b.volume.set(0, 0, 0, 2);
  b.transform = { x: 10, y: 0, z: 0, orientation: quarterTurn(1) };
  return { doc, a, b };
}

/** Bounds of the vertex positions in an ASCII OBJ. */
function objBounds(text: string): number[][] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const line of text.split('\n')) {
    if (!line.startsWith('v ')) continue;
    const p = line.split(' ').slice(1, 4).map(Number);
    p.forEach((v, i) => {
      min[i] = Math.min(min[i]!, v);
      max[i] = Math.max(max[i]!, v);
    });
  }
  return [min, max];
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('mesh export', () => {
  it('puts one file at the bottom middle, scaled', () => {
    const { doc } = scene();
    const s = { ...DEFAULT_EXPORT, format: 'obj' as const, scale: 0.5 };
    const { files, quads } = exportMeshes(doc, doc.scene.objects(), 'Street', s);
    expect(files.map((f) => f.name)).toEqual(['Street.obj']);
    expect(quads).toBe(6 + 6);
    const [min, max] = objBounds(text(files[0]!.data));
    // Both span x 0…11 and z −1…1 in the world (the turned tree reaches back): halved.
    expect(min).toEqual([-2.75, 0, -0.5]);
    expect(max).toEqual([2.75, 1, 0.5]);
  });

  it('turns to Z up for OBJ, never for glTF', () => {
    const { doc, a } = scene();
    const zUp = {
      ...DEFAULT_EXPORT,
      format: 'obj' as const,
      axes: 'z-up' as const,
      pivot: 'world' as const,
    };
    const [min, max] = objBounds(text(exportMeshes(doc, [a], 'x', zUp).files[0]!.data));
    // Height (y 0…2) is now z; depth z 0…1 is now −y.
    expect(min).toEqual([0, -1, 0]);
    expect(max).toEqual([4, 0, 2]);
    const glb = exportMeshes(doc, [a], 'x', { ...zUp, format: 'glb' }).files[0]!;
    const json = JSON.parse(
      text(glb.data.subarray(20, 20 + new DataView(glb.data.buffer).getUint32(12, true))),
    );
    // Vertices are counted from the node, which stands on the object's pivot.
    const at = json.nodes[0].translation as number[];
    expect(json.accessors[0].max.map((v: number, i: number) => v + at[i]!)).toEqual([4, 2, 1]);
  });

  it('writes a file per object, named by the template', () => {
    const { doc } = scene();
    const s = {
      ...DEFAULT_EXPORT,
      format: 'obj' as const,
      colors: 'texture' as const,
      separate: true,
      names: '{doc}_{object}',
    };
    const names = exportMeshes(doc, doc.scene.objects(), 'Street', s).files.map((f) => f.name);
    expect(names).toEqual([
      'Street_House.obj',
      'Street_House.mtl',
      'Street_House.png',
      'Street_Tree.obj',
      'Street_Tree.mtl',
      'Street_Tree.png',
    ]);
    const plain = exportMeshes(doc, doc.scene.objects(), 'Street', {
      ...s,
      format: 'stl',
      names: '{doc}',
    });
    expect(plain.files.map((f) => f.name)).toEqual(['Street-1.stl', 'Street-2.stl']);
  });

  it('cleans file names and stored settings', () => {
    expect(fileBase('{doc}/{object}', 'a:b', 'c*d', 3)).toBe('a_b_c_d');
    expect(vetExport({ ...DEFAULT_EXPORT, scale: -1, format: 'fbx' as 'glb' })).toEqual(
      DEFAULT_EXPORT,
    );
  });
});

/** The JSON of a .glb and its accessor data as numbers. */
function readGlb(data: Uint8Array) {
  const v = new DataView(data.buffer, data.byteOffset);
  const length = v.getUint32(12, true);
  const json = JSON.parse(text(data.subarray(20, 20 + length)));
  const values = (i: number): number[] => {
    const a = json.accessors[i];
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type as 'SCALAR']!;
    const at = 28 + length + json.bufferViews[a.bufferView].byteOffset;
    return Array.from({ length: a.count * size }, (_, k) => v.getFloat32(at + k * 4, true));
  };
  return { json, values };
}

describe('glTF as a scene', () => {
  /** A robot: a body, and an arm with its pivot at the shoulder, both in a group. */
  function robot() {
    const doc = VoxelDocument.createEmpty();
    const body = doc.scene.objects()[0]!;
    body.name = 'Body';
    for (let x = 0; x < 4; x++) for (let y = 0; y < 6; y++) body.volume.set(x, y, 0, 1);
    const arm = doc.scene.createObject('Arm');
    doc.scene.attach(arm, doc.scene.root);
    for (let y = 0; y < 4; y++) arm.volume.set(0, -y - 1, 0, 2);
    arm.transform = { x: 4, y: 6, z: 0, orientation: 0 };
    arm.pivot = [0, 0, 0];
    const group = groupNodes(doc, [body, arm], 'Robot')!;
    group.pivot = [2, 0, 0];
    doc.history.execute(
      new TransformCommand(
        'Move',
        [group],
        [group.transform],
        [{ x: 10, y: 0, z: 0, orientation: 0 }],
      ),
    );
    return { doc, body, arm, group };
  }
  const glb = (
    doc: VoxelDocument,
    patch: Partial<ExportSettings> = {},
    objects = doc.scene.objects(),
  ) =>
    readGlb(
      exportMeshes(doc, objects, 'x', { ...DEFAULT_EXPORT, pivot: 'world', ...patch }).files[0]!
        .data,
    );

  it('keeps groups, placements and pivots', () => {
    const { json, values } = glb(robot().doc, { scale: 0.5 });
    expect(json.scenes[0].nodes).toHaveLength(1);
    const group = json.nodes[json.scenes[0].nodes[0]];
    expect(group).toMatchObject({ name: 'Robot', translation: [6, 0, 0] });
    const [body, arm] = group.children.map((i: number) => json.nodes[i]);
    expect(body.name).toBe('Body');
    // The shoulder: 4 − 2 across, 6 up, halved; the arm hangs from it.
    expect(arm).toMatchObject({ name: 'Arm', translation: [1, 3, 0] });
    const pos = json.meshes[arm.mesh].primitives[0].attributes.POSITION;
    expect(json.accessors[pos].max[1]).toBe(0);
    expect(json.accessors[pos].min[1]).toBe(-2);
    expect(values(pos)).toHaveLength(json.accessors[pos].count * 3);
  });

  it('writes linked copies as one mesh, and a mirrored one inside out by its scale', () => {
    const { doc, body } = robot();
    const [copy] = linkedCopiesOf(doc, [body]);
    orientNodes(doc, [copy!], reflection(0), 'Flip');
    turnNodes(doc, [copy!], axisTurn(1, 30), [0, 0, 0], 'Turn');
    const { json } = glb(doc);
    expect(json.meshes).toHaveLength(2);
    const nodes = json.nodes.filter((n: { mesh: number }) => n.mesh === 0);
    expect(nodes).toHaveLength(2);
    expect(nodes.filter((n: { scale?: number[] }) => n.scale?.[0] === -1)).toHaveLength(1);
    // Read back, the file is the same scene.
    const mesh = readMesh([
      {
        name: 'x.glb',
        bytes: exportMeshes(doc, doc.scene.objects(), 'x', { ...DEFAULT_EXPORT, pivot: 'world' })
          .files[0]!.data,
      },
    ]);
    const t = worldTransform(copy!);
    const corner = localToWorld(t, 4, 6, 1);
    let nearest = Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3)
      nearest = Math.min(nearest, Math.hypot(...corner.map((v, a) => v - mesh.positions[i + a]!)));
    expect(nearest).toBeLessThan(1e-4);
  });

  it('animates turns and moves, an animation per clip', () => {
    const { doc, arm } = robot();
    const key = (frame: number, degrees: number) => {
      showFrame(doc, frame);
      setTurn(doc, arm, axisTurn(2, degrees));
      doc.history.execute(new KeyCommand(arm, frame, 'place', true, 0));
    };
    key(0, 0);
    key(4, 90);
    key(8, 270);
    doc.history.execute(new AnimationSettingsCommand(doc, { smooth: true, fps: 8, end: 8 }));
    const whole = glb(doc);
    expect(whole.json.animations).toHaveLength(1);
    const { channels, samplers } = whole.json.animations[0];
    expect(channels.map((c: { target: { path: string } }) => c.target.path)).toEqual([
      'translation',
      'rotation',
    ]);
    const turn = samplers[channels[1].sampler];
    expect(turn.interpolation).toBe('LINEAR');
    expect(whole.values(turn.input)).toEqual([0, 0.5, 1]);
    const q = whole.values(turn.output);
    // Neighbours never point away from each other, or an engine would go the long way.
    for (let i = 4; i < q.length; i += 4)
      expect([0, 1, 2, 3].reduce((s, k) => s + q[i + k]! * q[i - 4 + k]!, 0)).toBeGreaterThan(
        -1e-6,
      );
    expect(q[6]).toBeCloseTo(Math.SQRT1_2, 5);

    const range = (start: number, end: number) =>
      doc.history.execute(new AnimationSettingsCommand(doc, { clip: -1, start, end }));
    range(0, 4);
    addClip(doc, 'Wave');
    range(4, 8);
    addClip(doc, 'Rest');
    const clips = glb(doc).json.animations;
    expect(clips.map((a: { name: string }) => a.name)).toEqual(['Wave', 'Rest']);

    doc.history.execute(new AnimationSettingsCommand(doc, { smooth: false }));
    const held = glb(doc);
    const wave = held.json.animations[0];
    expect(wave.samplers.every((s: { interpolation: string }) => s.interpolation === 'STEP')).toBe(
      true,
    );
    expect(held.values(wave.samplers[0].input)).toEqual([0, 0.5, 0.625]);
  });

  it('shows model frames by scale and leaves hidden ones out when read back', () => {
    const doc = VoxelDocument.createEmpty();
    const o = doc.scene.objects()[0]!;
    o.volume.set(0, 0, 0, 1);
    doc.history.execute(new KeyCommand(o, 0, 'model', true, 0));
    showFrame(doc, 3);
    doc.history.execute(new KeyCommand(o, 3, 'model', true, 0));
    o.volume.set(0, 1, 0, 1);
    const { json, values } = glb(doc);
    expect(json.meshes).toHaveLength(2);
    const [a] = json.animations;
    expect(a.channels).toHaveLength(2);
    const first = a.samplers[a.channels[0].sampler];
    expect(values(first.input)).toEqual([0, 0.375, 3]);
    expect(values(first.output)).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
    const mesh = readMesh([
      { name: 'x.glb', bytes: exportMeshes(doc, [o], 'x', DEFAULT_EXPORT).files[0]!.data },
    ]);
    expect(mesh.count).toBe(12);
  });

  it('leaves still groups out of a file for one object', () => {
    const { doc, arm } = robot();
    const s = { separate: true, names: '{object}', pivot: 'own' as const };
    const { json } = glb(doc, s, [arm]);
    expect(json.nodes).toHaveLength(1);
    expect(json.nodes[0].translation).toBeUndefined();
  });
});

describe('printing and levels', () => {
  it('3MF: a closed part per colour, similar colours joined to a limit', () => {
    const doc = VoxelDocument.createEmpty();
    const o = doc.scene.objects()[0]!;
    for (const [i, color] of [0xff0000ff, 0xff0808f0, 0xffff0000].entries())
      doc.palette.setEntry(i + 1, { ...doc.palette.entry(i + 1), color });
    for (let x = 0; x < 6; x++) o.volume.set(x, 0, 0, x < 3 ? 1 : x < 4 ? 2 : 3);
    const model = (colorLimit: number) => {
      const s = { ...DEFAULT_EXPORT, format: '3mf' as const, scale: 2, colorLimit };
      return text(exportMeshes(doc, [o], 'Flag', s).files[0]!.data);
    };
    const all = model(0);
    expect(all.match(/<mesh>/g)).toHaveLength(3);
    expect(all).toContain('unit="millimeter"');
    expect(all.match(/<component /g)).toHaveLength(3);
    expect(all.match(/<item /g)).toHaveLength(1);
    const two = model(2);
    expect(two.match(/displaycolor="#[0-9A-F]{8}"/g)).toEqual([
      'displaycolor="#FF0000FF"',
      'displaycolor="#0000FFFF"',
    ]);
    // Z up, from the corner of the plate, 2 mm a voxel.
    const xs = [...two.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)];
    for (const k of [1, 2, 3]) {
      const v = xs.map((m) => Number(m[k]));
      expect([Math.min(...v), Math.max(...v)]).toEqual([0, k === 1 ? 12 : 2]);
    }
  });

  it('level: a model per distinct object and a map of placements', () => {
    const { doc, b } = scene();
    linkedCopiesOf(doc, [b]);
    const twin = doc.scene.createObject('Tree');
    doc.scene.attach(twin, doc.scene.root);
    twin.volume.set(0, 0, 0, 5);
    const s = { ...DEFAULT_EXPORT, format: 'level' as const, pivot: 'world' as const };
    const { files } = exportMeshes(doc, doc.scene.objects(), 'Street', s);
    const names = files.map((f) => f.name);
    expect(names.slice(0, 4)).toEqual([
      'Street.voxlevel',
      'models/House.glb',
      'models/Tree.glb',
      'models/Tree 2.glb',
    ]);
    expect(names).toContain('addons/damnvoxel_level/import_level.gd');
    const map = JSON.parse(text(files[0]!.data));
    expect(map.nodes.map((n: { model: number }) => n.model).sort()).toEqual([0, 1, 1, 2]);
    const tree = map.nodes[1];
    expect(tree.rotation[1]).toBeCloseTo(Math.SQRT1_2, 5);
    const { json } = readGlb(files[2]!.data);
    expect(json.nodes).toEqual([{ name: 'Tree', mesh: 0 }]);
  });

  it('STL and OBJ keep a mirrored object right side out', () => {
    const { doc, a } = scene();
    orientNodes(doc, [a], reflection(0), 'Flip');
    const s = { ...DEFAULT_EXPORT, format: 'stl' as const, pivot: 'world' as const };
    const mesh = readMesh([
      { name: 'a.stl', bytes: exportMeshes(doc, [a], 'x', s).files[0]!.data },
    ]);
    let volume = 0;
    for (let i = 0; i < mesh.count * 9; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [...mesh.positions.subarray(i, i + 9)] as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    expect(volume / 6).toBeCloseTo(8, 5);
  });
});
