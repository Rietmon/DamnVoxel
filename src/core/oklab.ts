import { alpha, blue, green, packRgba, red } from './color';

// OKLab keeps gradients even to the eye: a straight RGB blend dips in the middle.
function toLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function fromLinear(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
}

/** OKLab lightness (0…1) and the two colour axes. */
export function toOklab(rgba: number): [number, number, number] {
  const r = toLinear(red(rgba));
  const g = toLinear(green(rgba));
  const b = toLinear(blue(rgba));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function fromOklab([L, A, B]: [number, number, number], a: number): number {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return packRgba(
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a,
  );
}

/** How different two colours look, 0 (the same) to about 100 (black and white). */
export function colorDifference(a: number, b: number): number {
  const [p, q] = [toOklab(a), toOklab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Colour between two at `t` (0…1), blended in OKLab; alpha blends linearly. */
export function blendColor(from: number, to: number, t: number): number {
  const a = toOklab(from);
  const b = toOklab(to);
  const mix: [number, number, number] = [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  return fromOklab(mix, Math.round(alpha(from) + (alpha(to) - alpha(from)) * t));
}
