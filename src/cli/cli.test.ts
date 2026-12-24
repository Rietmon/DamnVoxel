import { describe, expect, it } from 'vitest';
import { readVox } from '../io/vox-read';
import { type CliIo, parseArgs, runCli } from './main';

/** Files in memory and captured output. */
function memoryIo(stdin = '') {
  const files = new Map<string, Uint8Array>();
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    read: (p) => files.get(p) ?? null,
    write: (p, b) => void files.set(p, b),
    stdin: () => stdin,
    out: (t) => void out.push(t),
    err: (t) => void err.push(t),
  };
  const run = (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    return runCli(argv, io);
  };
  return {
    files,
    out,
    err,
    io,
    run,
    text: () => out.join('\n'),
    doc: (p: string) => readVox(files.get(p)!),
  };
}

const ops = (o: unknown) => ['--ops', JSON.stringify(o)];

/** World cells of every voxel of the document: “x,y,z” → palette id. */
function worldCells(m: ReturnType<typeof memoryIo>, path: string): Map<string, number> {
  m.run('info', path, '--json');
  const cells = new Map<string, number>();
  const doc = m.doc(path);
  for (const o of doc.scene.objects()) {
    const t = o.transform;
    const b = o.volume.getBounds();
    if (!b) continue;
    for (let z = b.minZ; z <= b.maxZ; z++)
      for (let y = b.minY; y <= b.maxY; y++)
        for (let x = b.minX; x <= b.maxX; x++) {
          const c = o.volume.get(x, y, z);
          // Objects read from a file have no turn here; the place is a translation.
          if (c) cells.set(`${x + t.x},${y + t.y},${z + t.z}`, c);
        }
  }
  return cells;
}

describe('arguments', () => {
  it('reads options, flags, negative numbers and repeats', () => {
    const a = parseArgs(
      ['f.vox', '--size', '200', '--json', '--param=a=1', '--param', 'b=2', '-3'],
      new Set(['json']),
    );
    expect(a.positional).toEqual(['f.vox', '-3']);
    expect(a.options.get('size')).toEqual(['200']);
    expect(a.options.get('json')).toEqual(['true']);
    expect(a.options.get('param')).toEqual(['a=1', 'b=2']);
  });
});

describe('vox apply', () => {
  it('draws in world cells that stay put across saves', () => {
    const m = memoryIo();
    expect(m.run('new', 'a.vox')).toBe(0);
    expect(
      m.run('apply', 'a.vox', ...ops([{ op: 'box', from: [-2, 0, -2], to: [2, 0, 2], color: 5 }])),
    ).toBe(0);
    // The file stores the model from its corner; a second run must still hit the same cells.
    expect(m.run('apply', 'a.vox', ...ops([{ op: 'voxel', at: [-2, 0, -2], color: 9 }]))).toBe(0);
    const cells = worldCells(m, 'a.vox');
    expect(cells.size).toBe(25);
    expect(cells.get('-2,0,-2')).toBe(9);
    expect(cells.get('2,0,2')).toBe(5);
  });

  it('creates a missing file and an object to draw into', () => {
    const m = memoryIo();
    expect(
      m.run(
        'apply',
        'b.vox',
        ...ops({ op: 'sphere', center: [0, 5, 0], radius: 2, color: '#ff0000' }),
      ),
    ).toBe(0);
    const doc = m.doc('b.vox');
    expect(doc.scene.objects()).toHaveLength(1);
    expect(doc.scene.objects()[0]!.volume.voxelCount).toBeGreaterThan(20);
    expect(m.text()).toContain('saved b.vox');
  });

  it('modes: add keeps, erase removes, paint only recolours', () => {
    const m = memoryIo();
    m.run(
      'apply',
      'c.vox',
      ...ops([
        { op: 'box', from: [0, 0, 0], to: [3, 0, 0], color: 1 },
        { op: 'box', from: [2, 0, 0], to: [5, 0, 0], color: 2, mode: 'add' },
        { op: 'box', from: [0, 0, 0], to: [0, 0, 0], mode: 'erase' },
        { op: 'box', from: [5, 0, 0], to: [7, 0, 0], color: 3, mode: 'paint' },
      ]),
    );
    const cells = worldCells(m, 'c.vox');
    expect([...cells.keys()].sort()).toEqual(['1,0,0', '2,0,0', '3,0,0', '4,0,0', '5,0,0']);
    expect(cells.get('3,0,0')).toBe(1);
    expect(cells.get('4,0,0')).toBe(2);
    expect(cells.get('5,0,0')).toBe(3);
  });

  it('mirrors one half onto the other', () => {
    const m = memoryIo();
    m.run(
      'apply',
      'd.vox',
      ...ops([
        { op: 'box', from: [-3, 0, 0], to: [-1, 0, 0], color: 1 },
        { op: 'voxel', at: [2, 0, 0], color: 2 },
        { op: 'mirror', axis: 'x', at: 0 },
      ]),
    );
    const cells = worldCells(m, 'd.vox');
    expect([...cells.keys()].sort()).toEqual(
      ['-1,0,0', '-2,0,0', '-3,0,0', '0,0,0', '1,0,0', '2,0,0'].sort(),
    );
    expect(cells.get('2,0,0')).toBe(1);
  });

  it('works with several objects by name, and moves them', () => {
    const m = memoryIo();
    m.run(
      'apply',
      'e.vox',
      ...ops([
        { op: 'object', name: 'Left' },
        { op: 'box', from: [-5, 0, 0], to: [-4, 1, 0], color: 1 },
        { op: 'object', name: 'Right' },
        { op: 'voxel', at: [4, 0, 0], color: 2 },
        { op: 'move', object: 'Left', by: [0, 10, 0] },
      ]),
    );
    const doc = m.doc('e.vox');
    expect(doc.scene.objects().map((o) => o.name)).toEqual(['Left', 'Right']);
    const cells = worldCells(m, 'e.vox');
    expect(cells.has('-5,10,0')).toBe(true);
    // Two objects and no target: the step must say which.
    expect(m.run('apply', 'e.vox', ...ops({ op: 'voxel', at: [0, 0, 0], color: 1 }))).toBe(1);
    expect(m.err.join()).toContain('step 1 (voxel)');
  });

  it('stops at a bad step and saves nothing', () => {
    const m = memoryIo();
    m.run('new', 'f.vox');
    const before = m.files.get('f.vox');
    expect(
      m.run(
        'apply',
        'f.vox',
        ...ops([
          { op: 'voxel', at: [0, 0, 0], color: 1 },
          { op: 'box', from: [0, 0] },
        ]),
      ),
    ).toBe(1);
    expect(m.err.join()).toContain('step 2 (box)');
    expect(m.files.get('f.vox')).toBe(before);
  });

  it('sets exact palette colours and recolours by colour', () => {
    const m = memoryIo();
    m.run(
      'apply',
      'g.vox',
      ...ops([
        { op: 'palette', id: 10, color: '#123456' },
        { op: 'box', from: [0, 0, 0], to: [1, 1, 1], color: '#123456' },
        { op: 'replace', from: 10, to: 3 },
      ]),
    );
    const doc = m.doc('g.vox');
    expect(doc.palette.color(10) & 0xffffff).toBe(0x563412);
    expect([...worldCells(m, 'g.vox').values()]).toEqual(Array(8).fill(3));
  });
});

describe('vox program', () => {
  const tower = `const h = param('Height', 6, 1, 40); box(0, 0, 0, 1, h - 1, 1, color('#888888'));`;

  it('builds an object that keeps its program, and rebuilds it in place', () => {
    const m = memoryIo();
    expect(m.run('program', 'p.vox', '--code', tower, '--name', 'Tower', '--at', '10,0,0')).toBe(0);
    let doc = m.doc('p.vox');
    expect(doc.scene.objects().map((o) => o.name)).toEqual(['Tower']);
    expect(doc.scene.objects()[0]!.program?.params).toEqual({ Height: 6 });
    expect(worldCells(m, 'p.vox').has('10,5,0')).toBe(true);
    expect(
      m.run('program', 'p.vox', '--code', tower, '--object', 'Tower', '--param', 'Height=9'),
    ).toBe(0);
    doc = m.doc('p.vox');
    expect(doc.scene.objects()[0]!.volume.voxelCount).toBe(36);
    const cells = worldCells(m, 'p.vox');
    expect(cells.has('10,8,0')).toBe(true);
    expect(cells.has('10,9,0')).toBe(false);
  });

  it('reports an error with its line and saves nothing', () => {
    const m = memoryIo();
    expect(m.run('program', 'q.vox', '--code', 'box(0,0,0,1,1,1,1);\nnope();')).toBe(1);
    expect(m.err.join()).toContain('line 2');
    expect(m.files.has('q.vox')).toBe(false);
  });

  it('reads the program from standard input', () => {
    const m = memoryIo('set(0, 0, 0, 1);');
    expect(m.run('program', 'r.vox', '-')).toBe(0);
    expect(m.doc('r.vox').scene.objects()[0]!.volume.voxelCount).toBe(1);
  });
});

describe('looking at a model', () => {
  it('describes the scene, the palette and layers', () => {
    const m = memoryIo();
    m.run(
      'apply',
      's.vox',
      ...ops([
        { op: 'box', from: [0, 0, 0], to: [2, 0, 1], color: 1 },
        { op: 'voxel', at: [1, 0, 1], color: 2 },
      ]),
    );
    expect(m.run('info', 's.vox')).toBe(0);
    expect(m.text()).toContain('6 voxels');
    expect(m.run('palette', 's.vox', '--json')).toBe(0);
    expect(JSON.parse(m.text()).map((e: { id: number }) => e.id)).toEqual([1, 2]);
    expect(m.run('slice', 's.vox', '--axis', 'y', '--at', '0')).toBe(0);
    // From the top: X across, Z down.
    expect(m.text().split('\n').slice(1, 3)).toEqual(['aaa', 'aba']);
  });

  it('renders a PNG of the asked size', () => {
    const m = memoryIo();
    m.run('apply', 't.vox', ...ops({ op: 'box', from: [0, 0, 0], to: [3, 3, 3], color: 1 }));
    expect(m.run('render', 't.vox', 'shot.png', '--view', 'iso,top,front', '--size', '100')).toBe(
      0,
    );
    const png = m.files.get('shot.png')!;
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
    const view = new DataView(png.buffer, png.byteOffset);
    // Three views make rows of two.
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([200, 200]);
    expect(m.run('render', 't.vox', 'x.png', '--view', 'sideways')).toBe(1);
  });

  it('exports meshes', () => {
    const m = memoryIo();
    m.run('apply', 'u.vox', ...ops({ op: 'box', from: [0, 0, 0], to: [1, 1, 1], color: 1 }));
    expect(m.run('export', 'u.vox', 'out/u.stl')).toBe(0);
    expect(m.files.has('out/u.stl')).toBe(true);
    expect(m.text()).toContain('6 quads');
  });
});

describe('help', () => {
  it('prints the manual and its topics', () => {
    const m = memoryIo();
    expect(m.run('help')).toBe(0);
    expect(m.text()).toContain('Commands');
    m.run('help', 'ops');
    expect(m.text()).toContain('"op":"mirror"');
    expect(m.run('frobnicate')).toBe(1);
  });
});

describe('free turns and the new exports', () => {
  const bar = { op: 'box', from: [0, 0, 0], to: [9, 0, 1], color: 5 };

  it('turns by any angle about a pivot, and bakes the turn into voxels', () => {
    const m = memoryIo();
    const code = m.run(
      'apply',
      'a.vox',
      ...ops([bar, { op: 'pivot', at: [0, 0, 0] }, { op: 'rotate', axis: 'y', degrees: 30 }]),
    );
    expect(m.err).toEqual([]);
    expect(code).toBe(0);
    const o = m.doc('a.vox').scene.objects()[0]!;
    expect(o.transform.turn).toBeDefined();
    expect(o.volume.voxelCount).toBe(20);
    m.run('info', 'a.vox');
    expect(m.text()).toMatch(/turn/);
    // A mirror needs voxels on the grid: it says so and saves nothing.
    expect(m.run('apply', 'a.vox', ...ops({ op: 'mirror', axis: 'x', keep: 'min' }))).toBe(1);
    expect(m.err.join()).toContain('bake');
    expect(m.run('apply', 'a.vox', ...ops({ op: 'bake' }))).toBe(0);
    const baked = m.doc('a.vox').scene.objects()[0]!;
    expect(baked.transform.turn).toBeUndefined();
    expect(baked.volume.voxelCount).toBeGreaterThan(14);
    // Counter-clockwise seen from above: +x goes towards −z.
    const cells = [...worldCells(m, 'a.vox').keys()].map((k) => k.split(',').map(Number));
    expect(Math.min(...cells.map((c) => c[2]!))).toBeLessThan(-3);
  });

  it('writes a colour 3MF and a level', () => {
    const m = memoryIo();
    const more = { op: 'box', from: [0, 1, 0], to: [9, 1, 1], color: 80 };
    m.run('apply', 'a.vox', ...ops([bar, more]));
    expect(m.run('export', 'a.vox', 'a.3mf')).toBe(0);
    const xml = new TextDecoder('latin1').decode(m.files.get('a.3mf')!);
    expect(xml.startsWith('PK')).toBe(true);
    expect(m.run('export', 'a.vox', 'one.3mf', '--colors', '1')).toBe(0);
    expect(m.files.get('one.3mf')!.length).toBeLessThan(m.files.get('a.3mf')!.length);
    expect(m.run('export', 'a.vox', 'lvl.zip')).toBe(0);
    expect(m.text()).toContain('lvl.voxlevel');
    expect(m.text()).toContain('models/');
    expect(m.run('export', 'a.vox', 'smooth.stl', '--smooth')).toBe(0);
    expect(m.run('export', 'a.vox', 'a.fbx')).toBe(1);
  });
});
