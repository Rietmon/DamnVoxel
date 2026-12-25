# Drawing and shaping

## Action
Every drawing tool has three actions: **Add (A)**, **Erase (E)**, **Paint (P)**. Shift erases for a moment, Alt picks a color with the eyedropper.

## Brush (V)
- Size — the **[ ]** keys, the digits **1…9** or the slider in the bar; shape — cube or ball (**Q**).
- Mode (**Shift+Q**): *volume* — a ball of voxels in space; *plane* — draws on the plane where the stroke started; *surface* — lies on the model.
- A stroke can be locked to an axis or a line.
- Pen: pressure changes the size (turned on in the brush bar).

## Face (X)
Drag a face — the model extrudes or pushes in by as many layers as you dragged. **Shift+X** — the face stops at another color.

## Shapes
Box (**B**), line (**L**), rectangle (**R**), ellipse (**O**), sphere (**S**), cylinder (**C**), cone, pyramid, torus, stairs, arch. Drag over the floor or the model; **Ctrl** — set the height with the same gesture. The shape is applied when you release, and “Adjust last operation” changes its size afterwards.

## Smooth shapes — SDF (Shift+S)
Spheres, capsules and boxes that melt into each other softly, like clay; the softness of the blend is a number.

## Curve (J) and rope (Shift+J)
A Bézier curve becomes a voxel line of the thickness you want. A rope, chain or cable sags between two points by physics and stays an object with settings: kind, sag, thickness, colors.

## Stamp (Shift+V)
**Alt+B** makes a stamp from the selection (or the whole object); then it is placed with clicks, turned and flipped. A stamp can also come from the library.

## Sculpt (G)
For organic things: stones, ground, trees.
- **Grow, erode, smooth, bumps, flatten.**
- **Close gaps** fills cracks, holes and gaps narrower than the brush.
- **Press flat** pushes what stands out into the layer where the stroke began; the colors on top stay.
- **Texture** covers the surface with the [stamp](#stamp-shiftv), tile by tile: its bottom layer recolors the surface, the layers above stand out — bricks, planks, scales.

## Fill (Shift+F)
Fill an area of one color, a cavity inside the model, or remove the voxels that cannot be seen from outside.

## Mirror
**X, Y, Z** in the tool bar turn on the live mirror on those axes — everything you draw is repeated. The plane goes through the model center (**Alt+M**), the selection center or a place of your own; **Shift+M** — through a voxel center or between voxels.

## Color
The eyedropper (**I**) picks a color; “Replace color” (**Shift+P**) changes one color into another across the whole object; **. and ,** step through the colors of a ramp. More in [Color and materials](color.md).

## Slice
**Alt+S** hides everything on one side of a layer — draw inside the model; **Alt+↑ / Alt+↓** move the slice. The brush does not touch what is hidden.

## Three slices
**Alt+T** (or **View → Three slices to draw on**) opens the layers from the top, the front and the right side by side. Draw in them like on paper; the wheel goes through the layers, the layer behind shows faintly.
- **Aim** (or **Ctrl** and a press) moves the other two slices to the voxel under the pointer; colored frames show in 3D where the slices are.
- **Shift** erases, **Alt** picks a color, **Ctrl** and the wheel zoom, the right button moves the sheet; on a touch screen — two fingers. On a phone there is one slice at a time, with tabs.

## Ruler (Shift+R)
Drag from voxel to voxel, or click both: the ruler shows the size along every axis, both ends counted, and the straight distance between their middles. It is in the Move family; **Esc** clears it.

## Smooth view
**Shift+U** (or **View → Smooth surface**) shows the model with a smooth surface instead of cubes. The voxels do not change and you draw as usual; [mesh export](files.md#mesh-export-ctrle) can write the same surface.

## Radial menu
**`** (the key above Tab) or a long press on a phone — a ring of frequent commands under your finger.
