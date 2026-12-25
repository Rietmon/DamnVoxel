# Changelog

## Unreleased — 1.0.0, the first public release

### Editing
- Brush with volume, plane and surface modes, cube or ball, pen pressure, axis and plane locks.
- Face extrude and push, shapes (box, line, rectangle, ellipse, sphere, cylinder, cone, pyramid, torus, stairs, arch), smooth SDF shapes, Bézier curves and splines, stamps, sculpting (grow, erode, smooth, bumps, flatten, closing gaps, pressing flat, laying the stamp as a texture), fills, hollowing and removing hidden voxels.
- Three flat slices to draw on next to the 3D view, and a ruler between two voxels.
- A live mirror on any combination of axes, slicing, “adjust last operation”, unlimited undo for everything.
- Selection by rectangle, lasso, box and magic wand, which can climb steps and take similar colors; moving with turns by any angle, flips and scaling; arrays, loop, crop; named selection sets; editing only inside or outside the selection.

### Scene and color
- Objects, groups, layers, linked copies, booleans, aligning and putting on the ground, an asset library, reference pictures.
- Objects turn by any angle about their own pivot and keep their voxels; “Turn into voxels” resamples them when needed.
- Ropes, chains and cables between two points, cloth draped over objects.
- A 256-color palette with ramps, usage highlighting, names, row notes, a palette library and palette files in and out; painting with gradients, noise and splatter, tone shifts, blending and blurring, color lock; MagicaVoxel materials.

### Animation and render
- Model frames, place and turn keys on a timeline, smooth motion with ease, several clips in one file, baking, onion skin — compatible with `.vox`.
- Timeline keys can be picked together, dragged, copied and deleted.
- Path tracing with materials, light scattering inside Medium and Cloud, sky, HDR panoramas, fog, depth of field, bloom and denoising; a render window over editing; frames up to 8192 px, turntables and animations as GIF or video, isometric sprite sheets.

### Programs
- Shapes from JavaScript or from a node graph, with live parameters, stored inside `.vox`.

### Command line
- `pnpm vox`: new files, edit steps as JSON (shapes, mirror, fills, objects, booleans, palette), programs, scene info, text slices, PNG views drawn without a GPU, mesh export and voxelizing, for scripts and AI agents.
- An MCP server with the same commands as tools, pictures included.

### Files
- Lossless `.vox` reading and writing, tabs, autosave, version history, recovery of damaged files.
- Export to glTF / GLB with groups, pivots, shared meshes and animations, OBJ, PLY, STL with a closed mesh, 3MF with a part per color, and levels: a GLB per model, a placement map and an importer for Godot 4. The surface can be cubes or smooth, in the view too.
- Voxelizing glTF / OBJ / STL; pictures, height maps and slice sheets to voxels; PNG slices out.

### Interface
- Desktop and phone layouts, mouse, touchpad, finger and pen; MagicaVoxel, Blockbench and Blender key layouts with remapping; a command palette, a radial menu, number fields with expressions, light and dark themes; installs as a PWA and works offline.
