# Scene

![Village: a group of linked houses and a layer of trees](img/scene.png)

## Objects and groups
- The scene tree in the dock: the name is edited in place, the eye hides, the lock locks, dragging changes the order and the group.
- **Shift+N** — a new object, **Ctrl+G / Ctrl+Shift+G** — group / ungroup.
- In **Scene** mode (Tab): a click selects an object, a drag moves it, the gizmo handles move along an axis and turn, a double click edits the model.
- **End** puts the selection on the ground; “Arrange” aligns and spreads objects and has the place, the turn and the pivot as numbers.
- An object's size is unlimited: larger than 256 on a side, it is split into pieces when written to `.vox`.

## Turning and pivots
**Q / E** and the rings of the gizmo turn by the step chosen in the bar: 90°, 45°, 15°, 5° or 1°. At any angle the voxels stay whole: only the object turns, so nothing is lost and it can be turned back at any time.
- An object turns about its **pivot**. It is the middle of the model until you set it: “Arrange” puts it at the bottom, the middle, the selected voxels or by numbers. Put an arm's pivot at the shoulder and it swings from there, in [animation](animation.md) and in engines too.
- **Arrange → Back to the grid** — the closest quarter turn. **Turn into voxels** — resamples the object on the grid as it stands.
- MagicaVoxel only knows quarter turns: there a freely turned object shows at the closest one, and comes back turned when you open the file here. If it has to look turned there, use “Turn into voxels”.
- Booleans and merging take a freely turned object as voxels on the grid.

## Layers
At the bottom of the dock: the dot — the layer for new objects, the eye hides the whole layer, the lock locks it, ⤓ — move the selected objects onto the layer. Layers are saved in `.vox`.

## Linked copies
**Alt+D** — a copy that shares its voxels with the original: edit one and all of them change (the ∞ mark in the tree). “Unlink” makes the copy independent.

## Booleans
Merge, subtract, intersect objects; split an object into unconnected parts.

## Library
“Save selection” puts a piece with its colors and a thumbnail into browser storage — it is available in any document. A click inserts it as an object on the ground, “Stamp” takes it as a brush.

## References
A picture (with the button or by dragging it into the window) stands as a plane in the scene — at the front, side or top — or as a background behind the model; opacity, size, lock. References live in the tab and are not written to the file.

## Ropes and cloth
A rope, chain or cable — the **Shift+J** tool; its settings can be changed later. “Cloth” in Scene mode drapes a sheet over the selected objects — it settles by physics.
