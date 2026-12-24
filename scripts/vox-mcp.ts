/**
 * The editor's command line as an MCP server for AI agents (docs/cli.md), over standard input
 * and output:
 *
 *   node scripts/vox-mcp.ts [--root <folder with models>]      (default: the current folder)
 *
 * Tools read and write files inside that folder only. They run in a worker, so a program that
 * never ends is stopped without taking the server down.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';
import { runnerImport } from 'vite';

/** The longest a tool may take. Big exports and renders need seconds, not minutes. */
const LIMIT_MS = 60_000;

const repo = join(import.meta.dirname, '..');

type Args = Record<string, unknown>;
type Result = { content: { type: string; text?: string }[]; isError?: boolean };
interface Mcp {
  answer(
    line: string,
    run: (name: string, args: Args) => Promise<Result>,
    version: string,
  ): Promise<string | null>;
  callTool(
    name: string,
    args: Args,
    files: {
      read(path: string): Uint8Array | null;
      write(path: string, bytes: Uint8Array): void;
      deflate(bytes: Uint8Array): Uint8Array;
    },
  ): Result;
}

// The sources use extensionless imports, as bundlers do: load them through Vite, as vox.ts does.
const load = async () =>
  (
    await runnerImport<Mcp>('./src/cli/mcp.ts', {
      root: repo,
      configFile: false,
      logLevel: 'error',
    })
  ).module;

/** The absolute path, or an error when it leads out of the root, links included. */
function inside(root: string, path: string): string {
  const full = resolve(root, path);
  // The file may not be there yet: its nearest folder that is decides.
  let there = full;
  while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
  const way = relative(root, realpathSync(there));
  if (way.startsWith('..') || isAbsolute(way) || relative(root, full).startsWith('..'))
    throw new Error(`“${path}” is outside the server’s folder ${root}`);
  return full;
}

async function worker(root: string): Promise<void> {
  const { callTool } = await load();
  const files = {
    read: (path: string) => {
      const p = inside(root, path);
      return existsSync(p) && statSync(p).isFile() ? new Uint8Array(readFileSync(p)) : null;
    },
    write: (path: string, bytes: Uint8Array) => {
      const p = inside(root, path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, bytes);
    },
    deflate: (bytes: Uint8Array) => deflateSync(bytes),
  };
  parentPort!.on('message', ({ name, args }: { name: string; args: Args }) => {
    let result: Result;
    try {
      result = callTool(name, args, files);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      result = { content: [{ type: 'text', text: why }], isError: true };
    }
    parentPort!.postMessage(result);
  });
}

async function server(root: string): Promise<void> {
  const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const { answer } = await load();
  let current: Worker | null = null;

  function start(): Worker {
    // Its output goes to the log: standard output belongs to the protocol.
    const w = new Worker(import.meta.filename, { workerData: { root }, stdout: true });
    w.stdout.pipe(process.stderr);
    w.unref();
    return w;
  }

  function once(name: string, args: Args): Promise<Result> {
    current ??= start();
    const w = current;
    return new Promise((done, fail) => {
      const end = (then: () => void, drop: boolean) => {
        clearTimeout(timer);
        w.removeAllListeners('message');
        w.removeAllListeners('error');
        w.removeAllListeners('exit');
        w.unref();
        if (drop) {
          current = null;
          void w.terminate();
        }
        then();
      };
      const timer = setTimeout(
        () => end(() => fail(new Error(`Stopped after ${LIMIT_MS / 1000} s`)), true),
        LIMIT_MS,
      );
      w.ref();
      w.once('message', (r: Result) => end(() => done(r), false));
      w.once('error', (e) => end(() => fail(e), true));
      w.once('exit', () => end(() => fail(new Error('The tool quit')), true));
      w.postMessage({ name, args });
    });
  }

  // One tool at a time: two edits of one file must not cross.
  let queue: Promise<unknown> = Promise.resolve();
  const run = (name: string, args: Args) => {
    const turn = queue.then(() => once(name, args));
    queue = turn.catch(() => {});
    return turn;
  };

  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    const work = answer(line, run, version).then((reply) => {
      if (reply) process.stdout.write(`${reply}\n`);
      pending.delete(work);
    });
    pending.add(work);
  }
  // The client closed the line: finish what it asked for and go. The worker would keep the
  // process alive otherwise.
  await Promise.allSettled(pending);
  process.stdout.write('', () => process.exit());
}

if (isMainThread) {
  const at = process.argv.indexOf('--root');
  const given = at >= 0 ? process.argv[at + 1] : undefined;
  const root = resolve(process.env.INIT_CWD ?? process.cwd(), given ?? '.');
  if (!existsSync(root) || (at >= 0 && !given)) {
    process.stderr.write(`vox-mcp: no folder ${given ?? 'after --root'}\n`);
    process.exit(1);
  }
  await server(realpathSync(root));
} else await worker(workerData.root);
