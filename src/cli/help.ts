/**
 * The command line's own manual (docs/cli.md): complete enough that an agent can model from
 * it alone, without the editor's source.
 */

export const HELP = `vox - DamnVoxel on the command line: make and edit .vox models (MagicaVoxel format).

Usage: pnpm vox <command> [args] [--options]      (or: node scripts/vox.ts ...)

Commands
  new <file.vox> [--name N] [--force]        an empty document with one empty object
  info <file.vox> [--json]                   scene tree: objects, ids, places, bounds, colours
  palette <file.vox> [--all] [--json]        colours in use (or all 255) with voxel counts
  apply <file.vox> [steps.json | -] [--ops '<json>'] [--out other.vox] [--dry] [--render shot.png]
                                             run edit steps (JSON); creates the file if missing
  program <file.vox> [code.js | -] [--code '<js>'] [--name N] [--at x,y,z]
          [--object NAME] [--param name=value ...] [--render shot.png]
                                             build an object from a program (JS); --object rebuilds one
  render <file.vox> <out.png> [--view iso,front,right,top] [--size 400] [--objects a,b]
          [--columns n] [--no-grid]          picture of the scene for checking by eye
  slice <file.vox> [--object N] [--axis y] [--at n|n,m|all] [--json]
                                             layers of an object as text, one symbol per voxel
  export <file.vox> <out.glb|gltf|obj|ply|stl|3mf|zip> [--pivot bottom|center|own|world]
          [--scale 1] [--axes y-up|z-up] [--separate] [--smooth] [--colors 4]
                                             mesh export of the visible objects: glb keeps groups
                                             and animations, 3mf has a part per colour (--colors:
                                             at most so many), zip is a level: a glb per model,
                                             a placement map and an importer for Godot
  import <model.glb|gltf|obj|stl> <out.vox> [--size 64] [--hollow] [--up auto|y|z] [--force]
                                             voxelize a mesh into a new .vox
  help [ops | program | views | workflow]    more on a topic

Space: whole cells, Y up. The front looks from +Z, the right from +X, so +X is to the right
in the front view. A voxel (x, y, z) fills [x, x+1) × [y, y+1) × [z, z+1). Voxel steps use an
object's own cells; its place in the scene ("at") moves those cells as a whole.

Colours: a palette id 1…255 or "#rrggbb" (the nearest palette colour; set exact colours with
the "palette" step first). Files keep everything the editor knows, programs included: open
them in DamnVoxel or MagicaVoxel.

Exit code 0 on success, 1 on any error (the message says which step and why; nothing is saved).
`;

const OPS = `Steps for “vox apply”: a JSON list (or one object), applied in order, each one undo step.

  pnpm vox apply house.vox --ops '[{"op":"box","from":[0,0,0],"to":[9,0,9],"color":"#777777"}]'

Which object: voxel steps take "object" (name or id); without it they go to the object used
last in this run, or the only object; an empty new file gets “Object 1”.

Writing: "mode" is set (default: overwrite), add (only empty cells), erase, or paint (recolour
existing voxels only). Boxes and corners are inclusive and may come in any order.

Objects and scene
  {"op":"object", "name":"Roof", "at":[x,y,z]?, "parent":"Group"?}    new empty object, used next
  {"op":"use", "object":"Roof"}                                     draw into it from now on
  {"op":"move", "object", "to":[x,y,z] | "by":[dx,dy,dz]}           place in the parent
  {"op":"rotate", "object", "axis":"y", "turns":1}                  quarter turns, counter-clockwise
                                                                    seen from +axis; about its centre
  {"op":"rotate", "object", "axis":"y", "degrees":30}               any angle; the voxels stay as they are
  {"op":"pivot", "object", "at":[x,y,z]}                            the world point it turns about
  {"op":"bake", "object"}                                           free turns become voxels on the grid
  {"op":"flip", "object", "axis":"x"}                               mirror the object in place
  {"op":"duplicate", "object", "name"?, "by":[dx,dy,dz]?}           copy, used next
  {"op":"rename", "object", "name"}
  {"op":"delete", "object"}       {"op":"hide", "object"}       {"op":"show", "object"}
  {"op":"group", "objects":["A","B"], "name":"G"}
  {"op":"boolean", "object":"Target", "tools":["Cutter"], "mode":"union|subtract|intersect"}
                                  union merges the tools into the target and removes them

Voxels (in the object's cells)
  {"op":"voxel", "at":[x,y,z], "color"}
  {"op":"voxels", "cells":[[x,y,z],[x,y,z,"#ff0000"],...], "color"?}   many at once
  {"op":"box", "from":[x,y,z], "to":[x,y,z], "color"}
  {"op":"sphere", "center":[x,y,z], "radius":r, "color"}      r whole: odd width 2r+1; r+0.5: even
  {"op":"sphere", "from", "to", "color"}                      ellipsoid filling the box
  {"op":"cylinder", "base":[x,y,z], "radius":r, "height":h, "axis":"y", "color"}
                                  base is the centre of the bottom cap; negative h goes down
  {"op":"cylinder"|"cone"|"pyramid"|"torus"|"stairs"|"arch", "from", "to", "axis":"y",
   "down":false, "color"}         solids filling a box; axis is the way they rise, "down"
                                  puts the base at the top. stairs: "rise":"x"|"z", "back":true
  {"op":"line", "from", "to", "radius":0, "color"}            radius > 0: a capsule
  {"op":"erase", "at":[x,y,z]} or {"op":"erase", "from", "to"}
  {"op":"fill", "at":[x,y,z], "color", "any":false}           recolour the connected region of
                                                              that voxel's colour (any: of all colours)
  {"op":"replace", "from":"#aaaaaa", "to":"#bb0000", "all":false}   recolour (all: every object)
  {"op":"mirror", "axis":"x", "keep":"min|max|both", "at"?}   symmetry: copy one half onto the
                                  other. "at" is the plane coordinate (default: the object's middle;
                                  8 = between cells 7 and 8, 8.5 = through cell 8). both: only adds
  {"op":"hollow", "wall":1}       remove the inside, keep a shell this thick
  {"op":"clear"}                  empty the object

Programs and palette
  {"op":"program", "source":"<js>" | "file":"tree.js", "params":{}?, "name"?, "at"?,
   "object"?}                     see “vox help program”; "object" rebuilds that object
  {"op":"palette", "id":12, "color":"#c0392b", "name"?}     set a palette entry exactly
`;

const PROGRAM = `Programs: JavaScript that builds voxels, the same engine as the editor's program window.
The object keeps its program: in the editor its parameters become sliders.

  pnpm vox program scene.vox --name Tower --code 'cylinder(0,0,0,6,20,color("#888888"))'
  pnpm vox program scene.vox tree.js --param Seed=7 --at 20,0,0
  pnpm vox program scene.vox tree.js --object Tree --param Seed=8     (rebuild in place)

Coordinates as everywhere: whole cells, Y up. Colours inside a program are palette ids:
use color('#rrggbb') (nearest palette colour), color(r, g, b) or palette(n). 0 means empty.

  param(name, value, min, max, step)     a parameter; returns the value given with --param
  color('#rrggbb') | color(r,g,b) | palette(n)   a colour id
  set(x,y,z,c)  get(x,y,z)  erase(x,y,z)
  box(x0,y0,z0, x1,y1,z1, c)             inclusive corners
  sphere(cx,cy,cz, r, c)  ellipsoid(cx,cy,cz, rx,ry,rz, c)
  cylinder(x,y,z, r, h, c)  cone(x,y,z, r, h, c)   standing on (x,y,z), rising h along Y
  torus(cx,cy,cz, R, r, c)               lying in the XZ plane
  line(x0,y0,z0, x1,y1,z1, c, radius?)   radius: a capsule
  fill(x0,y0,z0, x1,y1,z1, (x,y,z) => c)            every cell gets what the function returns
  shape((x,y,z) => d, c, x0,y0,z0, x1,y1,z1)        cells whose centre has distance d <= 0;
                                                    c may be a function (x,y,z) => colour
  sd.sphere(x,y,z,r) sd.box(x,y,z,hx,hy,hz) sd.cylinder(x,y,z,r,h) sd.torus(x,y,z,R,r)
  sd.capsule(...) sd.union(a,b) sd.subtract(a,b) sd.intersect(a,b)
  sd.smoothUnion(a,b,k) sd.smoothSubtract(a,b,k)    signed distances, negative inside
  noise(x,y,z)  fbm(x,y,z,octaves)       Perlin noise about -1…1
  rand()  seed(n)                        seeded random 0…1
  lerp(a,b,t) clamp(v,a,b) smoothstep(a,b,t) ramp(t, [colours])
  log(...)                               printed after the run

Plain JS works (loops, functions, Math). Limits: 8 million voxels, 5 s is the editor's limit.
An error prints its line and saves nothing.
`;

const VIEWS_HELP = `Views for “render” (--view, comma-separated; several make a sheet):
  iso (front-right, from above)  iso-fl  iso-br  iso-bl
  front (from +Z)  back  right (from +X)  left  top (front at the bottom)  bottom
  all       every one of the above
  yaw:pitch degrees, e.g. 30:20 (yaw 0 = front, 90 = right; pitch up from the horizon)

Each view fits the scene, labels itself in the top left corner and shows the axes in the
lower left: X red, Y green, Z blue (a dot points at the viewer). Lines between voxels show
when a voxel is at least 6 pixels; dark outlines mark where the depth jumps. Flat light,
no shadows: for checking shape and colour, not for beauty.
`;

const WORKFLOW = `A way of working for agents

1. Plan in cells: decide the size (a character 16-32 tall, a house 30-60 wide), Y up,
   the front facing +Z. Put the model's middle at x = 0, z = 0, standing on y = 0.
2. Fix the colours: "palette" steps set exact ids, then draw with those ids.
3. Big forms first: boxes, spheres, cylinders, or a program for anything organic or
   repeated. One object per part you may want to move or recolour.
4. Look: “vox render model.vox shot.png” (iso, front, right, top), then read the picture.
   “vox info” for numbers, “vox slice --axis y --at n” for exact cells of a layer.
5. Fix with small steps; symmetric models: draw one half and "mirror".
6. Repeat 4-5. Steps are cheap; every run saves the file.

Example
  pnpm vox new hut.vox --name Hut
  pnpm vox apply hut.vox --ops '[
    {"op":"palette","id":1,"color":"#8b5a2b"}, {"op":"palette","id":2,"color":"#b03a2e"},
    {"op":"box","from":[-6,0,-5],"to":[6,7,5],"color":1},
    {"op":"box","from":[-5,1,-4],"to":[5,6,4],"mode":"erase"},
    {"op":"box","from":[-1,1,5],"to":[1,4,5],"mode":"erase"},
    {"op":"pyramid","from":[-7,8,-6],"to":[7,13,6],"color":2}]' --render hut.png
`;

const TOPICS: Record<string, string> = {
  ops: OPS,
  apply: OPS,
  program: PROGRAM,
  api: PROGRAM,
  views: VIEWS_HELP,
  render: VIEWS_HELP,
  workflow: WORKFLOW,
};

export function helpTopic(topic: string): string {
  return TOPICS[topic] ?? HELP;
}
