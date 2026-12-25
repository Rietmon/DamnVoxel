# Command line

`pnpm vox` (or `node scripts/vox.ts`) makes and edits `.vox` files without a browser: for scripts, batch jobs and AI agents that model by themselves. `pnpm vox help` is the full manual; its topics (`help ops`, `help program`, `help views`, `help workflow`) are written so that an agent can work from them alone. This page explains how it is built and why.

## Commands
| Command | What it does |
|---|---|
| `new` | an empty document with one empty object |
| `info` | the scene tree: ids, names, places, world bounds, colours in use; `--json` for programs |
| `palette` | the colours in use (or all of them) with voxel counts |
| `apply` | a JSON list of edit steps (see below); creates the file if there is none |
| `program` | an object from a program (docs/programs.md); `--object` rebuilds one with new code or parameters |
| `render` | a PNG of one view or a sheet of several, drawn on the CPU |
| `slice` | layers of an object as text, one symbol per voxel |
| `export`, `import` | mesh export (the extension is the format: `.glb`, `.gltf`, `.obj`, `.ply`, `.stl`, `.3mf`, `.zip` for a level), and voxelizing a mesh into a new file |

`apply` and `program` take `--render shot.png`: one call edits, saves and shows the result, the loop an agent runs over and over.

## Design
- **Through the document's commands.** Every step goes through `history.execute` / `push` with the same commands the editor uses (`core/scene-edit.ts`, `VoxelTransaction`, `ProgramCommand`, …), so a file made here is the file the editor would have made, programs and all.
- **World cells everywhere.** A `.vox` model is stored from its corner, so an object's own cells move when a file is saved and read again; world cells do not. Every step and every report (`info`, `slice`, the summary after `apply`) speaks in world cells, so the same coordinates hit the same voxels run after run.
- **One file per call.** Each command reads the file, does its work and writes the file back. No state lives between calls: an agent can stop anywhere, and the file is always what it looks like.
- **Fail whole.** A bad step stops `apply` with its number and the reason, and nothing is saved; a program with an error says its line and saves nothing. Exit code 0 on success, 1 on any error.
- **Colours as ids or `#rrggbb`.** A hex colour is the nearest palette entry, as in programs; a `palette` step sets an entry exactly.

## The picture
`cli/render.ts` draws without a GPU, so it runs anywhere Node runs: the visible faces from `meshForExport` as flat-lit quads in an orthographic view, two samples per pixel each way, a line between voxels once a voxel is 6 px or larger, dark outlines where the depth jumps, farther surfaces a little darker so openings read as openings, the view's name and the axes (X red, Y green, Z blue) in the corners. It is for checking shape and colour, not for beauty: the path tracer is in the editor.

Views: `iso` (front right), `iso-fl`, `iso-br`, `iso-bl`, `front` (from +Z), `back`, `right` (from +X), `left`, `top` (front at the bottom), `bottom`, `all`, or `yaw:pitch` in degrees. The default sheet is `iso,front,right,top`.

## Layout
- `src/cli/` is its own layer (`scripts/check-layers.ts`): it may use `core`, `kernels`, `formats`, `io` and the app modules that need no browser (`app/programs.ts`, `app/export.ts`, `app/mesh-import.ts`). It imports nothing from Node: files and the console come in through `CliIo`, so the tests run whole commands against files in memory (`cli/cli.test.ts`).
- `scripts/vox.ts` loads `cli/main.ts` through Vite (the sources use extensionless imports) and gives it the file system; paths count from where the command was typed.
- `cli/mcp.ts` is the MCP server and `scripts/vox-mcp.ts` its process: standard input and output, files, the worker.
- `cli/model.ts` opens and saves, finds objects and colours, builds programs; `cli/ops.ts` the steps; `cli/describe.ts` `info`, `palette` and `slice`; `cli/render.ts` the picture; `cli/help.ts` the manual.

## MCP server
`node scripts/vox-mcp.ts --root <folder>` offers the same commands as tools of the [Model Context Protocol](https://modelcontextprotocol.io/), for agents that call tools instead of a shell. A client starts it by itself:

```json
{
  "mcpServers": {
    "damnvoxel": {
      "command": "node",
      "args": ["/path/to/DamnVoxel/scripts/vox-mcp.ts", "--root", "/path/to/models"]
    }
  }
}
```

- **Tools:** `vox_help`, `vox_new`, `vox_info`, `vox_palette`, `vox_apply`, `vox_program`, `vox_render`, `vox_slice`, `vox_export`, `vox_import`. Each becomes a command line and goes through `runCli`, so there is one behaviour and one manual. `vox_render` returns its picture in the answer, and so do `vox_apply` and `vox_program` when `view` is given.
- **Protocol** (`cli/mcp.ts`): JSON-RPC 2.0, a message a line on standard input and output. The part that tools need is small, so it is written out here without a package. A mistake in a call comes back as the tool's answer with `isError`, for the agent to read and correct.
- **Running** (`scripts/vox-mcp.ts`): tools run one at a time in a worker thread. A call that takes over a minute is stopped together with the worker, and the next one gets a new worker.
- **Files:** tools read and write only inside `--root` (by default the folder the server was started in), links included.
- **Trust:** the folder is a guard against mistakes, not a sandbox. `vox_program` runs JavaScript with the rights of the server's process, so give the server only to agents you would let run a script.

## Limits
- `import` reads materials and vertex colours but not textures: decoding pictures needs the browser.
- Steps work on objects and the palette; selection, animation, layers and cameras are kept as they are but not edited here.
- A freely turned object can be drawn into and moved, but a mirror needs the grid: `bake` it first.
