/**
 * The command line of the editor (docs/cli.md): make and edit .vox files without a browser.
 *
 *   node scripts/vox.ts help        (or: pnpm vox help)
 *
 * The commands live in src/cli; this file only gives them the file system and the console.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { runnerImport } from 'vite';

const root = join(import.meta.dirname, '..');
// pnpm runs scripts from the package folder; paths are meant from where the command was typed.
const cwd = process.env.INIT_CWD ?? process.cwd();
const at = (path: string) => resolve(cwd, path);

// The sources use extensionless imports, as bundlers do: load them through Vite. The type is
// spelled out here so this file type-checks without pulling the sources into Node's rules.
interface CliIo {
  read(path: string): Uint8Array | null;
  write(path: string, bytes: Uint8Array): void;
  deflate(bytes: Uint8Array): Uint8Array;
  stdin(): string;
  out(text: string): void;
  err(text: string): void;
}
const { runCli } = (
  await runnerImport<{ runCli(argv: readonly string[], io: CliIo): number }>('./src/cli/main.ts', {
    root,
    configFile: false,
    logLevel: 'error',
  })
).module;

const code = runCli(process.argv.slice(2), {
  read: (path) => {
    const p = at(path);
    return existsSync(p) && statSync(p).isFile() ? new Uint8Array(readFileSync(p)) : null;
  },
  write: (path, bytes) => {
    const p = at(path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, bytes);
  },
  deflate: (bytes) => deflateSync(bytes),
  stdin: () => readFileSync(0, 'utf8'),
  out: (text) => {
    if (text) process.stdout.write(`${text}\n`);
  },
  err: (text) => process.stderr.write(`${text}\n`),
});
process.exitCode = code;
