import { zip } from './zip';

/**
 * 3MF for printing in several colours: a ZIP with one XML model. Every colour of a model is a
 * closed mesh of its own with its base material, and the model is an assembly of them: slicers
 * show it as one object with parts, each ready to get its filament.
 */

export interface PrintPart {
  name: string;
  /** sRGB, 0…255 each. */
  color: readonly [number, number, number];
  /** Millimetres, Z up. */
  vertices: Float32Array;
  triangles: Uint32Array;
}

export interface PrintModel {
  name: string;
  parts: PrintPart[];
}

const xml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
const num = (v: number) => {
  const s = (Math.round(v * 1e5) / 1e5).toString();
  return s === '-0' ? '0' : s;
};
const hex = (c: readonly number[]) =>
  `#${c.map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('')}`;

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

export function write3mf(models: readonly PrintModel[], title: string): Uint8Array {
  // One material per colour, whatever number of models use it.
  const colors = new Map<string, number>();
  const materials: string[] = [];
  for (const part of models.flatMap((m) => m.parts)) {
    const c = hex(part.color);
    if (colors.has(c)) continue;
    colors.set(c, colors.size);
    materials.push(`<base name="${c}" displaycolor="${c}FF"/>`);
  }
  const out: string[] = [
    HEAD,
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    `<metadata name="Title">${xml(title)}</metadata>\n`,
    '<metadata name="Application">DamnVoxel</metadata>\n',
    '<resources>\n',
    `<basematerials id="1">${materials.join('')}</basematerials>\n`,
  ];
  let id = 1;
  const items: number[] = [];
  for (const model of models) {
    const parts: number[] = [];
    for (const p of model.parts) {
      parts.push(++id);
      out.push(
        `<object id="${id}" type="model" name="${xml(p.name)}" pid="1" pindex="${colors.get(hex(p.color))}"><mesh>\n<vertices>\n`,
      );
      for (let i = 0; i < p.vertices.length; i += 3)
        out.push(
          `<vertex x="${num(p.vertices[i]!)}" y="${num(p.vertices[i + 1]!)}" z="${num(p.vertices[i + 2]!)}"/>\n`,
        );
      out.push('</vertices>\n<triangles>\n');
      for (let i = 0; i < p.triangles.length; i += 3)
        out.push(
          `<triangle v1="${p.triangles[i]}" v2="${p.triangles[i + 1]}" v3="${p.triangles[i + 2]}"/>\n`,
        );
      out.push('</triangles>\n</mesh></object>\n');
    }
    if (parts.length === 0) continue;
    items.push(++id);
    out.push(
      `<object id="${id}" type="model" name="${xml(model.name)}"><components>${parts
        .map((p) => `<component objectid="${p}"/>`)
        .join('')}</components></object>\n`,
    );
  }
  out.push(
    `</resources>\n<build>${items.map((i) => `<item objectid="${i}"/>`).join('')}</build>\n</model>\n`,
  );
  const text = (s: string) => new TextEncoder().encode(s);
  return zip([
    {
      name: '[Content_Types].xml',
      data: text(
        `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
      ),
    },
    {
      name: '_rels/.rels',
      data: text(
        `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
      ),
    },
    { name: '3D/3dmodel.model', data: text(out.join('')) },
  ]);
}
