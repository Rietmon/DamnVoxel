# Animation

![Timeline and onion skin](img/animation.png)

The **Animation** button at the top (or **Alt+A**) opens the timeline.

- **Frames:** the frame number, play (**Alt+/**), step forward and back (**Alt+. / Alt+,**), the range and frame rate, loop.
- **Model keys:** “+ Model” remembers the object's voxels on this frame — then draw the next frame. As in MagicaVoxel.
- **Place keys:** “+ Place” remembers where the object stands and how it is turned; moving or turning an animated object in the scene updates its key by itself. Groups have place keys too: a group of parts moves as one, each part with its own motion inside.
- **Smooth** glides objects between keys, turns included: an object turns about its [pivot](scene.md#turning-and-pivots), the short way round. **Ease** makes it start and stop softly at every key. Without “Smooth” a place holds until the next key.
- **Bake** writes the glide as a key on every frame — that is how MagicaVoxel will see it. MagicaVoxel knows no free turns, so there they become frames of voxels.
- **Onion skin:** the neighbouring frames shown faded — the previous one in blue, the next one in orange.

## Keys on the timeline
Every animated object and group has a row; click its name to select it. Diamonds are place keys, bars are model keys.
- Click a key to pick it and go to its frame; **Shift** or **Ctrl** picks more; dragging over empty space picks everything inside the frame.
- Drag picked keys to move them, with **Alt** to copy them. The copy button (**Ctrl+D** while the timeline has the focus) puts a copy of the picked keys at the current frame.
- With the focus on the timeline: **Delete** deletes, **Ctrl+A** picks all, **← →** move by a frame (with **Alt** — copy), **Esc** lets go.

## Several animations in one file
**Clips ▾** names pieces of the timeline: walk, jump, idle. A clip has its own range and loop; choose one and only it plays. Clips are saved in `.vox` and go to [GLB](files.md#mesh-export-ctrle) as separate animations; without clips the whole range is one animation.

## Files
Animation is written to `.vox` and to GLB / glTF. GIF and video come from the [render](render.md#frame-series).
