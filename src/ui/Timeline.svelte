<script lang="ts">
  import type { Editor } from '../app/editor';
  import { keysOf, sameKey } from '../app/key-selection';
  import {
    AnimationSettingsCommand,
    addClip,
    animatedNodes,
    clampShift,
    type KeyRef,
    removeClip,
    renameClip,
  } from '../core/animation';
  import Icon from './Icon.svelte';
  import NumberField from './NumberField.svelte';
  import Popover from './Popover.svelte';

  interface Props {
    editor: Editor;
  }
  const { editor }: Props = $props();
  /** Height of a row of keys, px. */
  const ROW = 22;
  const frame = $derived(editor.animFrame);
  const playing = $derived(editor.playing);
  const sceneVersion = $derived(editor.sceneVersion);
  const history = $derived(editor.historyVersion);
  const active = $derived(editor.activeObject);
  const view = $derived(editor.view);
  let track = $state<HTMLElement>();

  const anim = $derived.by(() => {
    void $sceneVersion;
    void $history;
    return { ...editor.doc.animation };
  });
  const selected = $derived(editor.selectedNodes);
  const picked = $derived(editor.keySelection.store);
  /** A row per animated node; the edited one is there even without keys. */
  const rows = $derived.by(() => {
    void $sceneVersion;
    void $history;
    const nodes = animatedNodes(editor.doc);
    const mine = $selected.length > 0 ? $selected : $active ? [$active] : [];
    const all = [...nodes, ...mine.filter((n) => !nodes.includes(n))];
    return all.map((node) => ({ node, name: node.name, mine: mine.includes(node), keys: keysOf(node) }));
  });
  const live = $derived.by(() => {
    void $picked;
    void $sceneVersion;
    void $history;
    return editor.keySelection.keys;
  });
  const span = $derived(Math.max(1, anim.end - anim.start));
  const pos = (f: number) => `${((f - anim.start) / span) * 100}%`;
  let lanes = $state<HTMLElement>();
  let clipsButton = $state<HTMLElement>();
  let clipsOpen = $state(false);
  /** Keys being dragged: how far, and whether copies are being put there. */
  let drag = $state<{ by: number; copy: boolean } | null>(null);
  /** The rectangle that picks keys, in pixels of the lanes. */
  let band = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const isPicked = (r: KeyRef) => live.some((q) => sameKey(q, r));

  /** Follows the pointer from a press until it is let go. */
  function follow(e: PointerEvent, el: HTMLElement, move: (ev: PointerEvent) => void, end: (ev: PointerEvent, ok: boolean) => void): void {
    el.setPointerCapture(e.pointerId);
    const stop = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
      end(ev, ev.type === 'pointerup');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  }

  /** A press on a key picks it; a drag takes every picked key along, with Alt as copies. */
  function grabKey(e: PointerEvent, ref: KeyRef): void {
    if (e.button !== 0 || !lanes) return;
    e.stopPropagation();
    lanes.focus({ preventScroll: true });
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const was = editor.keySelection.includes(ref);
    if (!was) {
      if (add) editor.keySelection.toggle([ref]);
      else editor.keySelection.set([ref]);
    }
    const width = lanes.getBoundingClientRect().width;
    const frames = (ev: PointerEvent) =>
      clampShift(editor.keySelection.keys, ((ev.clientX - e.clientX) / width) * span);
    let moved = false;
    follow(
      e,
      lanes,
      (ev) => {
        moved ||= Math.abs(ev.clientX - e.clientX) > 3;
        if (moved) drag = { by: frames(ev), copy: ev.altKey };
      },
      (ev, ok) => {
        drag = null;
        if (moved) {
          if (ok) editor.keySelection.shift(frames(ev), ev.altKey);
        } else if (was && add) editor.keySelection.toggle([ref]);
        else if (!add) {
          editor.keySelection.set([ref]);
          editor.goToFrame(ref.frame);
        }
      },
    );
  }

  /** A drag over empty lanes picks the keys inside; a click goes to the frame. */
  function grabLanes(e: PointerEvent): void {
    if (e.button !== 0 || !lanes) return;
    const el = lanes;
    el.focus({ preventScroll: true });
    const at = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top, w: r.width };
    };
    const from = at(e);
    const before = e.shiftKey ? editor.keySelection.keys : [];
    follow(
      e,
      el,
      (ev) => {
        const p = at(ev);
        if (!band && Math.hypot(p.x - from.x, p.y - from.y) < 4) return;
        band = { x0: Math.min(from.x, p.x), y0: Math.min(from.y, p.y), x1: Math.max(from.x, p.x), y1: Math.max(from.y, p.y) };
        const f0 = anim.start + (band.x0 / p.w) * span;
        const f1 = anim.start + (band.x1 / p.w) * span;
        const inside = rows.filter((_, i) => (i + 1) * ROW > band!.y0 && i * ROW < band!.y1);
        const found = inside.flatMap((r) => keysOf(r.node, f0, f1));
        editor.keySelection.set([...before, ...found.filter((k) => !before.some((q) => sameKey(q, k)))]);
      },
      (ev, ok) => {
        if (!band && ok) {
          if (!ev.shiftKey) editor.keySelection.set([]);
          const p = at(ev);
          editor.goToFrame(anim.start + Math.round(Math.max(0, Math.min(1, p.x / p.w)) * span));
        }
        band = null;
      },
    );
  }

  /** What a key press does to the picked keys; false when it is not for them. */
  function keyCommand(e: KeyboardEvent): boolean {
    const keys = editor.keySelection;
    const command = e.ctrlKey || e.metaKey;
    if (command && e.code === 'KeyA') {
      keys.selectAll();
      return true;
    }
    if (live.length === 0) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') return keys.remove();
    if (command && e.code === 'KeyD') return keys.duplicateAt($frame);
    if (e.key === 'Escape') keys.set([]);
    else if (e.key === 'ArrowLeft') keys.shift(-1, e.altKey);
    else if (e.key === 'ArrowRight') keys.shift(1, e.altKey);
    else return false;
    return true;
  }

  function laneKeys(e: KeyboardEvent): void {
    if (!keyCommand(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function chooseClip(clip: number): void {
    editor.doc.history.execute(new AnimationSettingsCommand(editor.doc, { clip }));
    const { start, end } = editor.doc.animation;
    if ($frame < start || $frame > end) editor.goToFrame(start);
  }

  function settings(patch: Record<string, number | boolean>, merge: boolean): void {
    editor.doc.history.execute(new AnimationSettingsCommand(editor.doc, patch), { merge });
  }

  /** Dragging along the track scrubs frames. */
  function scrub(e: PointerEvent): void {
    if (e.button !== 0 || !track) return;
    const el = track;
    el.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      editor.goToFrame(anim.start + Math.round(t * span));
    };
    at(e);
    const move = (ev: PointerEvent) => at(ev);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  const run = (id: string) => editor.actions.run(id);
  const key = (id: string) => editor.actions.shortcut(id) ?? '';
  const onKey = $derived(rows.some((r) => r.mine && r.keys.some((k) => k.frame === $frame)));
</script>

<div class="timeline" role="toolbar" aria-label="Animation">
  <div class="controls">
    <button type="button" class="btn icon" aria-label="Previous frame" data-tip="Previous frame" data-key={key('anim.prev')} onclick={() => run('anim.prev')}>◀</button>
    <button
      type="button"
      class="btn icon play"
      class:on={$playing}
      aria-label={$playing ? 'Stop' : 'Play'}
      data-tip={$playing ? 'Stop' : 'Play'}
      data-key={key('anim.play')}
      onclick={() => run('anim.play')}>{$playing ? '❚❚' : '▶'}</button
    >
    <button type="button" class="btn icon" aria-label="Next frame" data-tip="Next frame" data-key={key('anim.next')} onclick={() => run('anim.next')}>▶▏</button>
    <span class="num frame">
      <NumberField label="Frame" value={$frame} min={0} max={9999} onChange={(v) => editor.goToFrame(v)} />
    </span>
  </div>
  <div class="track" bind:this={track} role="slider" tabindex="-1" aria-label="Frame" aria-valuemin={anim.start} aria-valuemax={anim.end} aria-valuenow={$frame} onpointerdown={scrub}>
    {#each Array.from({ length: Math.min(span, 200) + 1 }, (_, i) => anim.start + Math.round((i * span) / Math.min(span, 200))) as f (f)}
      <span class="tick" style:left={pos(f)}></span>
    {/each}
    <span class="head" style:left={pos(Math.min(anim.end, Math.max(anim.start, $frame)))}></span>
  </div>
  <div class="range">
    <button
      type="button"
      class="btn clip"
      bind:this={clipsButton}
      class:on={anim.clip >= 0}
      aria-expanded={clipsOpen}
      data-tip="Animations of the file: each is a named range and goes into GLB on its own"
      onclick={() => (clipsOpen = !clipsOpen)}>{anim.clips[anim.clip]?.name ?? 'Clips'} ▾</button
    >
    <span class="num">
      <NumberField label="Start" value={anim.start} min={0} max={anim.end} tip="Start of the range" onChange={(v, live) => settings({ start: v }, live)} onEnd={() => editor.doc.history.closeMerge()} />
    </span>
    <span class="dash">–</span>
    <span class="num">
      <NumberField label="End" value={anim.end} min={anim.start} max={9999} tip="End of the range" onChange={(v, live) => settings({ end: v }, live)} onEnd={() => editor.doc.history.closeMerge()} />
    </span>
    <span class="num fps">
      <NumberField label="Frames per second" value={anim.fps} min={1} max={60} suffix=" fps" onChange={(v, live) => settings({ fps: v }, live)} onEnd={() => editor.doc.history.closeMerge()} />
    </span>
    <button type="button" class="btn" class:on={anim.loop} aria-pressed={anim.loop} data-tip="Loop" onclick={() => settings({ loop: !anim.loop }, false)}>⟳</button>
    <button
      type="button"
      class="btn"
      class:on={anim.smooth}
      aria-pressed={anim.smooth}
      data-tip="Smooth: the place and the turn glide between keys instead of holding until the next one"
      onclick={() => {
        settings({ smooth: !anim.smooth }, false);
        editor.goToFrame($frame);
      }}>Smooth</button
    >
    {#if anim.smooth}
      <button
        type="button"
        class="btn"
        class:on={anim.ease}
        aria-pressed={anim.ease}
        data-tip="Ease: start and stop softly at every key"
        onclick={() => {
          settings({ ease: !anim.ease }, false);
          editor.goToFrame($frame);
        }}>Ease</button
      >
      <button
        type="button"
        class="btn"
        data-tip="Bake the glide into keys on every frame — this is how MagicaVoxel will see it"
        onclick={() => run('anim.bake')}>Bake</button
      >
    {/if}
  </div>
  <div class="keys">
    <button
      type="button"
      class="btn"
      class:on={$view.onion}
      aria-pressed={$view.onion}
      data-tip="Onion skin: neighbor key frames are shown faded (earlier in blue, later in orange)"
      data-key={key('view.onion')}
      onclick={() => run('view.onion')}>Onion</button
    >
    <button type="button" class="btn" data-tip="Model frame here: a copy of what is visible; edits go into it" onclick={() => run('anim.keyModel')}>+ Model</button>
    <button type="button" class="btn" data-tip="Place key here: move or turn the object and the key updates" onclick={() => run('anim.keyPlace')}>+ Place</button>
    <button type="button" class="btn icon" aria-label="Copy the picked keys to this frame" data-tip="Copy the picked keys to this frame" data-key={key('anim.duplicateKeys')} disabled={live.length === 0} onclick={() => run('anim.duplicateKeys')}>
      <Icon name="copy" />
    </button>
    <button type="button" class="btn icon" aria-label="Delete the picked keys, or those of this frame" data-tip={live.length > 0 ? `Delete the picked keys (${live.length})` : 'Remove the keys of this frame'} disabled={!onKey && live.length === 0} onclick={() => run('anim.deleteKeys')}>
      <Icon name="close" />
    </button>
  </div>
  {#if rows.some((r) => r.keys.length > 0)}
    <div class="rows">
      <div class="names">
        {#each rows as r (r.node.id)}
          <button type="button" class="name" class:on={r.mine} style:height="{ROW}px" title={r.name} onclick={() => editor.selectNodes([r.node])}>{r.name}</button>
        {/each}
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div class="lanes" bind:this={lanes} role="group" tabindex="0" aria-label="Keys: drag to move, with Alt to copy; drag over empty space to pick several" style:height="{rows.length * ROW}px" onpointerdown={grabLanes} onkeydown={laneKeys} ondragstart={(e) => e.preventDefault()}>
        {#each rows as r, i (r.node.id)}
          <span class="lane" class:on={r.mine} style:top="{i * ROW}px" style:height="{ROW}px"></span>
          {#each r.keys as k (`${k.kind}${k.frame}`)}
            {@const on = isPicked(k)}
            {@const at = k.frame + (on && drag && !drag.copy ? drag.by : 0)}
            {#if at >= anim.start && at <= anim.end}
              <button type="button" tabindex="-1" class="mark {k.kind}" class:on style:left={pos(at)} style:top="{i * ROW}px" style:height="{ROW}px" aria-label="{k.kind === 'model' ? 'Model' : 'Place'} key of {r.name}, frame {k.frame}" aria-pressed={on} onpointerdown={(e) => grabKey(e, k)}></button>
            {/if}
            {#if on && drag?.copy && drag.by !== 0 && k.frame + drag.by <= anim.end}
              <span class="mark on ghost {k.kind}" style:left={pos(k.frame + drag.by)} style:top="{i * ROW}px" style:height="{ROW}px"></span>
            {/if}
          {/each}
        {/each}
        <span class="head" style:left={pos(Math.min(anim.end, Math.max(anim.start, $frame)))}></span>
        {#if band}
          <span class="band" style:left="{band.x0}px" style:top="{band.y0}px" style:width="{band.x1 - band.x0}px" style:height="{band.y1 - band.y0}px"></span>
        {/if}
      </div>
    </div>
  {/if}
</div>
{#if clipsOpen && clipsButton}
  <Popover anchor={clipsButton} label="Animations of the file" onClose={() => (clipsOpen = false)}>
    <div class="clips">
      <button type="button" class="btn" class:on={anim.clip < 0} onclick={() => chooseClip(-1)}>No clip: the range by itself</button>
      {#each anim.clips as c, i (i)}
        <div class="row">
          <button type="button" class="btn go" class:on={anim.clip === i} onclick={() => chooseClip(i)}>{c.start}–{c.end}</button>
          <input type="text" value={c.name} aria-label="Name of the clip" spellcheck="false" onchange={(e) => renameClip(editor.doc, i, e.currentTarget.value)} />
          <button type="button" class="btn icon" aria-label="Delete the clip" data-tip="Delete the clip; its keys stay" onclick={() => removeClip(editor.doc, i)}><Icon name="close" /></button>
        </div>
      {/each}
      <button type="button" class="btn" onclick={() => addClip(editor.doc)}>+ Clip of frames {anim.start}–{anim.end}</button>
      <p>Choose a clip and its range, loop and playback are its own.</p>
    </div>
  </Popover>
{/if}

<style>
  .timeline {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    min-height: 44px;
    padding: 4px 10px;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }
  .controls,
  .range,
  .keys {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .play {
    color: var(--accent);
  }
  .num {
    width: 52px;
  }
  .fps {
    width: 64px;
  }
  .dash {
    color: var(--text-faint);
  }
  .track {
    position: relative;
    flex: 1;
    min-width: 160px;
    height: 28px;
    border-radius: var(--radius-s);
    background: var(--surface-2);
    cursor: ew-resize;
    touch-action: none;
  }
  .tick {
    position: absolute;
    top: 18px;
    width: 1px;
    height: 6px;
    background: var(--line-strong);
  }
  .rows {
    display: flex;
    flex: 1 0 100%;
    gap: 8px;
    max-height: 30vh;
    overflow-y: auto;
  }
  .names {
    flex: none;
    width: 112px;
  }
  .name {
    display: block;
    width: 100%;
    border: 0;
    background: none;
    overflow: hidden;
    padding: 0 6px;
    border-radius: var(--radius-s);
    color: var(--text-faint);
    font-size: 12px;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name.on {
    color: var(--text);
  }
  .lanes {
    position: relative;
    flex: 1;
    margin: 0 8px;
    cursor: crosshair;
    touch-action: none;
    user-select: none;
  }
  .lanes:focus-visible {
    outline: 1px solid var(--line-strong);
    outline-offset: 2px;
  }
  .lane {
    position: absolute;
    left: -8px;
    right: -8px;
    border-bottom: 1px solid var(--line);
  }
  .lane.on {
    background: var(--surface-2);
  }
  /* The button is wider than the mark in it: a finger has to hit it. */
  .mark {
    position: absolute;
    width: 20px;
    margin-left: -10px;
    padding: 0;
    border: 0;
    background: none;
    cursor: grab;
    touch-action: none;
  }
  .mark::before {
    content: '';
    position: absolute;
    left: 5px;
    top: 50%;
    width: 9px;
    height: 9px;
    margin-top: -5px;
    border: 1px solid var(--surface);
    background: var(--text-dim);
  }
  .mark.place::before {
    rotate: 45deg;
  }
  .mark.model::before {
    left: 7px;
    width: 5px;
    height: 15px;
    margin-top: -8px;
    border-radius: 2px;
  }
  .mark.on::before {
    background: var(--accent);
  }
  .ghost {
    opacity: 0.6;
    pointer-events: none;
  }
  .band {
    position: absolute;
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    pointer-events: none;
  }
  .clip {
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .clips {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 260px;
  }
  .clips .row {
    display: flex;
    gap: 6px;
  }
  .clips .go {
    min-width: 64px;
    font: 12px var(--mono);
  }
  .clips input {
    flex: 1;
    min-width: 0;
    height: var(--control);
    padding: 0 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-s);
    background: var(--surface-2);
  }
  .clips p {
    margin: 0;
    color: var(--text-faint);
    font-size: 12px;
  }
  @media (max-width: 700px) {
    .names {
      width: 64px;
    }
  }
  .head {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--text);
    pointer-events: none;
  }
</style>
