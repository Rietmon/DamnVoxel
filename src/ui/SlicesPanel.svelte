<script lang="ts">
  import { onMount } from 'svelte';
  import type { Editor } from '../app/editor';
  import { SLICE_VIEWS, type SliceAxis } from '../app/slice-views';
  import type { Vec3i } from '../core/coords';
  import Icon from './Icon.svelte';
  import SliceView from './SliceView.svelte';

  interface Props {
    editor: Editor;
  }
  const { editor }: Props = $props();
  const active = $derived(editor.activeObject);
  const point = $derived(editor.slicePoint);
  let aim = $state(false);
  /** The view a phone shows; there is room for one. */
  let one = $state<SliceAxis>(1);
  let fits = $state(0);

  /** The middle of the object: where its shape most likely is. */
  function middle(): Vec3i {
    const b = editor.activeObject.get()?.volume.getBounds();
    if (!b) return [0, 0, 0];
    return [
      Math.floor((b.minX + b.maxX) / 2),
      Math.floor((b.minY + b.maxY) / 2),
      Math.floor((b.minZ + b.maxZ) / 2),
    ];
  }
  function fit(): void {
    editor.setSlicePoint(middle());
    fits++;
  }
  // Another object: its own middle.
  $effect(() => {
    void $active;
    editor.setSlicePoint(middle());
  });
  onMount(() => () => editor.setSlicePoint(null));
</script>

<div class="slices" role="group" aria-label="Three slices">
  <div class="bar">
    <div class="seg" role="radiogroup" aria-label="What a press does">
      <button type="button" role="radio" aria-checked={!aim} class:on={!aim} data-tip="Draw with the brush size, color and action · Shift — erase, Alt — pick color" onclick={() => (aim = false)}>Draw</button>
      <button type="button" role="radio" aria-checked={aim} class:on={aim} data-tip="Put the other two layers where you press · or hold Ctrl" onclick={() => (aim = true)}>Aim</button>
    </div>
    <button type="button" class="btn" data-tip="The whole object in every view, through its middle" onclick={fit}>Fit</button>
    <div class="seg tabs" role="radiogroup" aria-label="Which slice">
      {#each SLICE_VIEWS as v (v.axis)}
        <button type="button" role="radio" aria-checked={one === v.axis} class:on={one === v.axis} onclick={() => (one = v.axis)}>{v.title}</button>
      {/each}
    </div>
    <span class="hint">Wheel — layer, Ctrl+wheel — zoom, right button — move</span>
    <button type="button" class="btn icon close" aria-label="Close the slices" onclick={() => editor.actions.run('ui.slices')}><Icon name="close" /></button>
  </div>
  {#if $point}
    <div class="views">
      {#each SLICE_VIEWS as v (v.axis)}
        <div class="one" class:on={one === v.axis}>
          <SliceView {editor} axis={v.axis} title={v.title} point={$point} {aim} onPoint={(p) => editor.setSlicePoint(p)} fitKey="{$active?.id ?? ''}|{fits}" />
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .slices {
    display: flex;
    flex: none;
    flex-direction: column;
    height: clamp(180px, 34vh, 420px);
    border-top: 1px solid var(--line);
    background: var(--surface);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
  }
  .hint {
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .close {
    margin-left: auto;
  }
  .tabs {
    display: none;
  }
  .views {
    display: flex;
    flex: 1;
    gap: 1px;
    min-height: 0;
    background: var(--line);
  }
  .one {
    display: flex;
    flex: 1;
    min-width: 0;
  }
  @media (max-width: 700px) {
    .hint,
    .one:not(.on) {
      display: none;
    }
    .tabs {
      display: flex;
    }
  }
</style>
