import { meshChunk, meshScratch, PADDED_VOLUME, QUAD_WORDS } from '../kernels/mesher';
import type { MeshRequest, MeshResponse } from './mesh-protocol';

type Mesher = (padded: Uint16Array, out: Uint32Array) => number;

function answer({ id, padded }: MeshRequest, mesh: Mesher): void {
  const out = meshScratch();
  const quads = mesh(padded, out);
  const vertices = out.slice(0, quads * QUAD_WORDS);
  const response: MeshResponse = { id, vertices, quads, padded };
  self.postMessage(response, { transfer: [vertices.buffer, padded.buffer] });
}

/**
 * Mesh worker: padded chunk in, packed vertices out, both as transferables. A bigger block is for
 * the smooth surface, whose code loads when it is first asked for.
 */
self.onmessage = (event: MessageEvent<MeshRequest>) => {
  const request = event.data;
  if (request.padded.length === PADDED_VOLUME) return answer(request, meshChunk);
  import('../kernels/smooth')
    .then(({ meshSmooth }) => answer(request, meshSmooth))
    .catch((e) =>
      // Thrown outside the promise it reaches the pool as this worker's error.
      setTimeout(() => {
        throw e;
      }),
    );
};
