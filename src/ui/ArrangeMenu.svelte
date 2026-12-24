<script lang="ts">
  import type { Editor } from '../app/editor';
  import { placeNode, placePivot } from '../core/arrange';
  import { worldPivot } from '../core/pivot';
  import { setTurn, worldBounds } from '../core/scene-edit';
  import { turnOf } from '../core/transform';
  import { anglesOfTurn, turnOfAngles } from '../core/turn';
  import NumberField from './NumberField.svelte';

  interface Props {
    editor: Editor;
  }
  const { editor }: Props = $props();
  const sceneVersion = $derived(editor.sceneVersion);
  const selected = $derived(editor.selectedNodes);

  const AXES = ['X', 'Y', 'Z'] as const;
  const EDGES = [
    ['min', 'start'],
    ['center', 'middle'],
    ['max', 'end'],
  ] as const;
  const run = (id: string) => editor.actions.run(id);

  /** The node the numbers show: the first selected one. */
  const node = $derived($selected[0] ?? null);
  const box = $derived.by(() => {
    void $sceneVersion;
    return node ? worldBounds([node]) : null;
  });
  const angles = $derived.by(() => {
    void $sceneVersion;
    return node ? anglesOfTurn(turnOf(node.transform).turn) : [0, 0, 0];
  });
  const pivot = $derived.by(() => {
    void $sceneVersion;
    return node ? worldPivot(node) : [0, 0, 0];
  });

  /** The angles while one field is dragged: reading them back mid-way could swap them around. */
  let held: number[] | null = null;
  function turnTo(axis: number, value: number, live: boolean): void {
    if (!node) return;
    held ??= [...angles];
    held[axis] = value;
    setTurn(editor.doc, node, turnOfAngles(held[0]!, held[1]!, held[2]!), live);
  }
  function release(): void {
    held = null;
    editor.doc.history.closeMerge();
  }
</script>

<div class="menu">
  <section>
    <h3>Align to the edited object</h3>
    <div class="grid">
      <span></span>
      {#each EDGES as [, title] (title)}<span class="col">{title}</span>{/each}
      {#each AXES as axis (axis)}
        <span class="row">{axis}</span>
        {#each EDGES as [edge] (edge)}
          <button
            type="button"
            class="btn"
            data-tip="Align on {axis}: {edge === 'min' ? 'low edge' : edge === 'max' ? 'high edge' : 'middle'}"
            onclick={() => run(`scene.align.${axis.toLowerCase()}.${edge}`)}
            >{edge === 'min' ? '⇤' : edge === 'max' ? '⇥' : '↔'}</button
          >
        {/each}
      {/each}
    </div>
  </section>
  <section class="buttons">
    <button type="button" class="btn" data-key={editor.actions.shortcut('scene.ground') ?? ''} onclick={() => run('scene.ground')}
      >Put on the ground</button
    >
  </section>
  {#if node && box}
    <section>
      <h3>“{node.name}”: position of the box corner</h3>
      <div class="numbers">
        {#each AXES as axis, i (axis)}
          <label class="field">
            <span>{axis}</span>
            <NumberField
              label="Position {axis}"
              value={i === 0 ? box.minX : i === 1 ? box.minY : box.minZ}
              onChange={(v, live) => placeNode(editor.doc, node, i, v, live)}
              onEnd={() => editor.doc.history.closeMerge()}
            />
          </label>
        {/each}
      </div>
    </section>
    <section>
      <h3>Turn, degrees</h3>
      <div class="numbers">
        {#each AXES as axis, i (axis)}
          <label class="field">
            <span>{axis}</span>
            <NumberField
              label="Turn around {axis}"
              value={angles[i]!}
              step={1}
              decimals={Number.isInteger(angles[i]!) ? 0 : 1}
              reset={0}
              onChange={(v, live) => turnTo(i, v, live)}
              onEnd={release}
            />
          </label>
        {/each}
      </div>
      {#if node.transform.turn}
        <div class="buttons">
          <button type="button" class="btn" data-tip="Quarter turns closest to how it stands now" onclick={() => run('scene.straighten')}
            >Back to the grid</button
          >
          <button type="button" class="btn" data-tip="Voxels resampled where the object stands, straight again; MagicaVoxel sees free turns only this way" onclick={() => run('scene.bakeTurn')}
            >Turn into voxels</button
          >
        </div>
      {/if}
    </section>
    <section>
      <h3>Pivot: the point it turns about</h3>
      <div class="numbers">
        {#each AXES as axis, i (axis)}
          <label class="field">
            <span>{axis}</span>
            <NumberField
              label="Pivot {axis}"
              value={pivot[i]!}
              step={0.5}
              decimals={Number.isInteger(pivot[i]!) ? 0 : 1}
              onChange={(v, live) => placePivot(editor.doc, node, i, v, live)}
              onEnd={() => editor.doc.history.closeMerge()}
            />
          </label>
        {/each}
      </div>
      <div class="buttons">
        <button type="button" class="btn" onclick={() => run('scene.pivot.bottom')}>Bottom</button>
        <button type="button" class="btn" onclick={() => run('scene.pivot.center')}>Center</button>
        <button type="button" class="btn" data-tip="The middle of the voxels selected in the object: a hinge, a shoulder" onclick={() => run('scene.pivot.selection')}
          >Selected voxels</button
        >
      </div>
    </section>
  {/if}
</div>

<style>
  .menu {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 300px;
    padding: 12px;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  h3 {
    margin: 0;
    color: var(--text-faint);
    font-size: 12px;
    font-weight: 500;
  }
  .grid {
    display: grid;
    grid-template-columns: 24px repeat(3, 1fr);
    gap: 4px;
    align-items: center;
  }
  .col,
  .row {
    color: var(--text-dim);
    font-size: 11px;
    text-align: center;
  }
  .buttons {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
  }
  .numbers {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .field {
    display: grid;
    gap: 2px;
    color: var(--text-dim);
    font-size: 11px;
  }
</style>
