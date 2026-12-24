import {
  type AnimationSettings,
  animatedNodes,
  type Clip,
  DEFAULT_ANIMATION,
  keyFrames,
} from '../core/animation';
import type { VoxelDocument } from '../core/document';

/**
 * Timeline settings in .vox: range, speed, smoothness and the named animations, as JSON in the
 * root transform's dictionary. MagicaVoxel has nowhere for them; the keys themselves are its own
 * frames. A file whose settings are the usual ones gets nothing extra.
 */

export const MOTION_KEY = '_vx_animation';

/** The last frame anything has a key on. */
export function lastKeyFrame(doc: VoxelDocument): number {
  return animatedNodes(doc).reduce((m, n) => Math.max(m, ...keyFrames(n)), 0);
}

/** The settings for the file; null when opening it would give the same without them. */
export function writeMotion(doc: VoxelDocument): string | null {
  const { frame: _, ...a } = doc.animation;
  const d = DEFAULT_ANIMATION;
  const usual =
    a.start === d.start &&
    a.end === Math.max(d.end, lastKeyFrame(doc)) &&
    a.fps === d.fps &&
    a.loop === d.loop &&
    !a.smooth &&
    !a.ease &&
    a.clips.length === 0;
  return usual ? null : JSON.stringify({ v: 1, ...a });
}

const frameNumber = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(0, Math.min(9999, Math.round(v)))
    : fallback;

/** Settings read back into a document; damaged ones leave the usual. */
export function readMotion(doc: VoxelDocument, text: string | undefined): void {
  if (!text) return;
  let o: Partial<Record<keyof AnimationSettings, unknown>>;
  try {
    o = JSON.parse(text);
  } catch {
    return;
  }
  if (typeof o !== 'object' || o === null) return;
  const a = doc.animation;
  const range = (r: { start?: unknown; end?: unknown }) => {
    const start = frameNumber(r.start, a.start);
    return { start, end: Math.max(start, frameNumber(r.end, a.end)) };
  };
  const clips: Clip[] = (Array.isArray(o.clips) ? o.clips : [])
    .filter((c) => typeof c === 'object' && c !== null && typeof c.name === 'string')
    .map((c) => ({ name: c.name, ...range(c), loop: c.loop !== false }));
  Object.assign(a, range(o), {
    fps: Math.max(1, Math.min(60, frameNumber(o.fps, a.fps))),
    loop: o.loop !== false,
    smooth: o.smooth === true,
    ease: o.ease === true,
    clips,
    clip: typeof o.clip === 'number' && clips[o.clip] ? o.clip : -1,
  } satisfies Partial<AnimationSettings>);
}
