<script lang="ts">
  import type { Editor } from '../app/editor';
  import { type ExportSettings, fileBase, formatColors, MESH_FORMATS, type MeshFormat } from '../app/export-settings';
  import Icon from './Icon.svelte';
  import NumberField from './NumberField.svelte';

  /** Mesh export (docs/formats.md, “Mesh export”): the format and how the meshes are laid out. */
  interface Props {
    editor: Editor;
  }
  const { editor }: Props = $props();
  const open = $derived(editor.exportOpen);
  const s = $derived(editor.exportSettings);
  const docName = $derived(editor.docName);
  const set = (patch: Partial<ExportSettings>) => editor.exportSettings.update((v) => ({ ...v, ...patch }));
  const close = () => editor.exportOpen.set(false);

  const FORMATS: Record<MeshFormat, { title: string; tip: string }> = {
    glb: { title: 'GLB', tip: 'glTF in one file: engines, Blender, the web. PBR materials' },
    gltf: { title: 'glTF', tip: 'glTF as text, data inside' },
    obj: { title: 'OBJ', tip: 'OBJ + MTL + PNG palette, as in MagicaVoxel' },
    ply: { title: 'PLY', tip: 'Color in vertices: MeshLab, scans, point clouds' },
    stl: { title: 'STL', tip: 'For 3D printing: shape only, a closed mesh' },
    '3mf': { title: '3MF', tip: 'For 3D printing in color: a closed part per color, ready for its filament' },
    level: { title: 'Level', tip: 'A GLB per model and a map of where they stand, with an importer for Godot 4' },
  };
  const PIVOTS = [
    { id: 'bottom', title: 'Bottom', tip: 'The origin is the middle of the bottom: the model stands on the floor' },
    { id: 'center', title: 'Center', tip: 'The middle of the model box' },
    { id: 'own', title: 'Pivot', tip: 'The pivot of the object, set in Scene → Arrange; for several objects, the scene origin' },
    { id: 'world', title: 'As in the scene', tip: 'The scene origin' },
  ] as const;

  const colorKind = $derived(formatColors($s.format));
  const isGltf = $derived($s.format === 'glb' || $s.format === 'gltf' || $s.format === 'level');
  const isPrint = $derived($s.format === '3mf');
  const extension = $derived($s.format === 'level' ? 'zip' : $s.format);
  const example = $derived(
    fileBase(
      $s.separate && !/\{object\}|\{n\}/.test($s.names) ? `${$s.names}-{n}` : $s.names,
      $docName,
      'Object 1',
      1,
    ),
  );
</script>

<svelte:window onkeydown={(e) => $open && e.key === 'Escape' && close()} />

{#if $open}
  <div class="backdrop" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()}>
    <div class="dialog" role="dialog" aria-modal="true" aria-label="Export mesh">
      <header>
        <h2>Export mesh</h2>
        <span class="grow"></span>
        <button type="button" class="btn icon" aria-label="Close" onclick={close}><Icon name="close" /></button>
      </header>
      <div class="body">
        <div class="seg wide" role="radiogroup" aria-label="Format">
          {#each MESH_FORMATS as f (f)}
            <button type="button" role="radio" aria-checked={$s.format === f} class:on={$s.format === f} data-tip={FORMATS[f].tip} onclick={() => set({ format: f })}>{FORMATS[f].title}</button>
          {/each}
        </div>
        <p class="hint">{FORMATS[$s.format].tip}.</p>

        <div class="row">
          <span>Color</span>
          {#if colorKind === 'choice'}
            <span class="seg" role="radiogroup" aria-label="Color">
              <button type="button" role="radio" aria-checked={$s.colors === 'vertex'} class:on={$s.colors === 'vertex'} onclick={() => set({ colors: 'vertex' })}>In vertices</button>
              <button type="button" role="radio" aria-checked={$s.colors === 'texture'} class:on={$s.colors === 'texture'} onclick={() => set({ colors: 'texture' })}>Palette texture</button>
            </span>
          {:else}
            <span class="note">{colorKind === 'vertex' ? 'in vertices' : colorKind === 'parts' ? 'a part per color' : 'no color'}</span>
          {/if}
        </div>
        {#if isPrint}
          <label class="row">
            <span>At most colors</span>
            <span class="num"><NumberField label="At most this many colors; 0: all" tip="Similar colors go together until this many are left: the number of filaments. 0 — all of them" value={$s.colorLimit} min={0} max={255} reset={0} onChange={(v) => set({ colorLimit: v })} /></span>
          </label>
        {:else}
          <div class="row">
            <span>Surface</span>
            <span class="seg" role="radiogroup" aria-label="Surface">
              <button type="button" role="radio" aria-checked={!$s.smooth} class:on={!$s.smooth} data-tip="Voxel faces, merged where they have one color" onclick={() => set({ smooth: false })}>Cubes</button>
              <button type="button" role="radio" aria-checked={$s.smooth} class:on={$s.smooth} data-tip="Steps become slopes, edges round off; more faces" onclick={() => set({ smooth: true })}>Smooth</button>
            </span>
          </div>
        {/if}
        {#if !isPrint}
        <div class="row">
          <span>Origin</span>
          <span class="seg" role="radiogroup" aria-label="Origin">
            {#each PIVOTS as p (p.id)}
              <button type="button" role="radio" aria-checked={$s.pivot === p.id} class:on={$s.pivot === p.id} data-tip={p.tip} onclick={() => set({ pivot: p.id })}>{p.title}</button>
            {/each}
          </span>
        </div>
        {/if}
        <div class="row">
          <span>Up axis</span>
          {#if isGltf}
            <span class="note">Y — glTF requires it</span>
          {:else if isPrint}
            <span class="note">Z — the plate is the floor</span>
          {:else}
            <span class="seg" role="radiogroup" aria-label="Up axis">
              <button type="button" role="radio" aria-checked={$s.axes === 'y-up'} class:on={$s.axes === 'y-up'} data-tip="Engines, Blender importing with Y up" onclick={() => set({ axes: 'y-up' })}>Y</button>
              <button type="button" role="radio" aria-checked={$s.axes === 'z-up'} class:on={$s.axes === 'z-up'} data-tip="3D printing, CAD, Blender without a turn" onclick={() => set({ axes: 'z-up' })}>Z</button>
            </span>
          {/if}
        </div>
        <label class="row">
          <span>{isPrint ? 'Voxel size, mm' : 'Voxel size'}</span>
          <span class="num"><NumberField label="Voxel size in file units" value={$s.scale} min={0.001} max={1000} step={0.1} decimals={3} reset={1} onChange={(v) => set({ scale: v })} /></span>
        </label>
        <label class="check"><input type="checkbox" checked={$s.selectedOnly} onchange={(e) => set({ selectedOnly: e.currentTarget.checked })} />Selected only</label>
        {#if $s.format !== 'level'}
        <label class="check"><input type="checkbox" checked={$s.separate} onchange={(e) => set({ separate: e.currentTarget.checked })} />One file per object</label>
        {/if}
        <label class="row">
          <span>File name</span>
          <input class="text" type="text" value={$s.names} spellcheck="false" oninput={(e) => set({ names: e.currentTarget.value })} />
        </label>
        <p class="hint">
          <code>{'{doc}'}</code> — document, <code>{'{object}'}</code> — object, <code>{'{n}'}</code> — number. For example: <b>{example}.{extension}</b>
          {#if $s.format !== 'level' && $s.separate || ($s.format === 'obj' && $s.colors === 'texture')} — the files come as one ZIP{/if}
        </p>
      </div>
      <footer>
        <span class="hint">
          {#if isGltf}Groups, pivots, linked copies and animations go into the file.
          {:else if isPrint}Visible objects as one model, colors as its parts.
          {:else}Visible objects as they stand now.{/if}
        </span>
        <button type="button" class="btn go" onclick={() => void editor.files.exportMesh()}>Export</button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 6vh 12px 12px;
    background: rgb(0 0 0 / 40%);
  }
  .dialog {
    display: flex;
    flex-direction: column;
    width: min(520px, 100%);
    max-height: 86vh;
    border: 1px solid var(--line-strong);
    border-radius: 12px;
    background: var(--surface);
    box-shadow: 0 16px 48px rgb(0 0 0 / 50%);
    overflow: hidden;
  }
  header,
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 10px 10px 16px;
  }
  header {
    border-bottom: 1px solid var(--line);
  }
  footer {
    border-top: 1px solid var(--line);
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  .grow {
    flex: 1;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 16px;
    overflow-y: auto;
  }
  .wide {
    display: flex;
  }
  .wide > button {
    flex: 1;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
    min-height: 32px;
    color: var(--text-dim);
  }
  .num {
    width: 96px;
  }
  .note {
    color: var(--text-faint);
  }
  .text {
    flex: 1;
    max-width: 260px;
    height: var(--control);
    padding: 0 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-s);
    background: var(--surface-2);
    font: 13px var(--mono);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    cursor: pointer;
  }
  .check input {
    accent-color: var(--accent);
  }
  .hint {
    margin: 0;
    color: var(--text-faint);
    font-size: 12px;
  }
  footer .hint {
    flex: 1;
  }
  code {
    font: 12px var(--mono);
    color: var(--text-dim);
  }
  .go {
    background: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
    padding: 0 14px;
  }
  .go:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-text);
    filter: brightness(1.08);
  }
</style>
