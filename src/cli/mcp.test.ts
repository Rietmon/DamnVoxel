import { describe, expect, it } from 'vitest';
import { readVox } from '../io/vox-read';
import { answer, callTool, type FileIo, PROTOCOL_VERSIONS, type ToolResult } from './mcp';

function memory() {
  const files = new Map<string, Uint8Array>();
  const io: FileIo = {
    read: (p) => {
      if (p.startsWith('/')) throw new Error(`“${p}” is outside`);
      return files.get(p) ?? null;
    },
    write: (p, b) => void files.set(p, b),
  };
  const call = (name: string, args: Record<string, unknown>) => callTool(name, args as never, io);
  return { files, call };
}

const said = (r: ToolResult) =>
  r.content.map((c) => (c.type === 'text' ? c.text : `[${c.mimeType}]`)).join('\n');

describe('tools', () => {
  it('build a model step by step and show it', () => {
    const { files, call } = memory();
    const box = { op: 'box', from: [0, 0, 0], to: [3, 1, 3], color: '#ff0000' };
    const made = call('vox_apply', { path: 'a.vox', steps: [box], view: 'iso,front' });
    expect(made.isError).toBeUndefined();
    expect(said(made)).toContain('saved a.vox');
    expect(said(made)).not.toContain('picture.png');
    const image = made.content.find((c) => c.type === 'image');
    // A PNG, and it is in the answer, not on the disk.
    expect(image?.type === 'image' && atob(image.data).slice(1, 4)).toBe('PNG');
    expect([...files.keys()]).toEqual(['a.vox']);
    expect(readVox(files.get('a.vox')!).scene.objects()[0]!.volume.voxelCount).toBe(32);

    const code = 'const h = param("H", 3, 1, 9, 1);\nfor (let y = 0; y < h; y++) set(0, y, 0, 1);';
    const tower = call('vox_program', {
      path: 'a.vox',
      code,
      name: 'Tower',
      at: [10, 0, 0],
      params: { H: 5 },
    });
    expect(said(tower)).toContain('“Tower”');
    expect(said(tower)).toContain('5 voxels, 10,0,0 … 10,4,0');
    expect(said(call('vox_info', { path: 'a.vox' }))).toContain('Tower');
    expect(said(call('vox_slice', { path: 'a.vox', object: 'Tower', at: [0, 4] }))).toContain(
      'y = 4',
    );
    expect(
      call('vox_render', { path: 'a.vox', objects: ['Tower'], size: 64 }).content,
    ).toHaveLength(2);
    call('vox_export', { path: 'a.vox', out: 'a.glb', smooth: true });
    expect(files.has('a.glb')).toBe(true);
  });

  it('tell what is wrong with a call instead of failing', () => {
    const { files, call } = memory();
    const wrong = (name: string, args: Record<string, unknown>) => {
      const r = call(name, args);
      expect(r.isError, name).toBe(true);
      return said(r);
    };
    expect(wrong('vox_info', {})).toContain('“path” is missing');
    expect(wrong('vox_info', { path: 'no.vox' })).toContain('No file');
    expect(wrong('vox_info', { path: '--json' })).toContain('not a file name');
    expect(wrong('vox_apply', { path: 'a.vox', steps: '[]' })).toContain('must be array');
    expect(wrong('vox_apply', { path: 'a.vox', steps: [{ op: 'fly' }] })).toContain('fly');
    expect(wrong('vox_slice', { path: 'a.vox', axis: 'w' })).toContain('one of x, y, z');
    expect(wrong('vox_new', { path: 'a.vox', nmae: 'A' })).toContain('no “nmae”');
    // A file out of bounds: the reason, without a stack.
    expect(wrong('vox_info', { path: '/etc/x.vox' })).toBe('vox: “/etc/x.vox” is outside');
    expect(files.size).toBe(0);
  });
});

describe('protocol', () => {
  const ask = async (
    message: unknown,
    run = async (): Promise<ToolResult> => ({ content: [] }),
  ) => {
    const line = typeof message === 'string' ? message : JSON.stringify(message);
    const reply = await answer(line, run, '1.0');
    return reply === null ? null : JSON.parse(reply);
  };

  it('agrees on a version the client knows', async () => {
    const init = (protocolVersion: string) =>
      ask({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } });
    expect((await init('2025-03-26')).result.protocolVersion).toBe('2025-03-26');
    expect((await init('1999-01-01')).result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
    expect((await init('2025-06-18')).result.capabilities).toEqual({ tools: {} });
  });

  it('lists tools with schemas, and every required argument is described', async () => {
    const { tools } = (await ask({ jsonrpc: '2.0', id: 'a', method: 'tools/list' })).result;
    expect(tools.length).toBeGreaterThan(8);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object');
      for (const r of t.inputSchema.required ?? [])
        expect(t.inputSchema.properties[r]).toBeDefined();
    }
  });

  it('runs tools and reports a crash as the tool’s answer', async () => {
    const call = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'vox_info' } };
    const ok = await ask(call, async () => ({ content: [{ type: 'text', text: 'hi' }] }));
    expect(ok).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: { content: [{ type: 'text', text: 'hi' }] },
    });
    const bad = await ask(call, () => Promise.reject(new Error('Stopped after 60 s')));
    expect(bad.result.isError).toBe(true);
    expect((await ask({ ...call, params: { name: 'rm' } })).error.code).toBe(-32602);
  });

  it('answers what it cannot do and keeps quiet to notifications', async () => {
    expect((await ask('{')).error.code).toBe(-32700);
    expect((await ask([])).error.code).toBe(-32600);
    expect((await ask({ jsonrpc: '2.0', id: 1, method: 'resources/list' })).error.code).toBe(
      -32601,
    );
    expect((await ask({ jsonrpc: '2.0', id: 1, method: 'ping' })).result).toEqual({});
    expect(await ask({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await ask({ jsonrpc: '2.0', id: 1, result: {} })).toBeNull();
  });
});
