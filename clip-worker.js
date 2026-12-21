/* Runs the TinyCLIP image model off the main thread, so the viewfinder stays smooth. In: { id, px } (224 x 224 RGBA). Out: { id, v } (512 numbers, length 1). */
import * as ort from './vendor/ort/ort.wasm.min.mjs';
const M = [0.48145466, 0.4578275, 0.40821073], D = [0.26862954, 0.26130258, 0.27577711], N = 224 * 224;
ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1; // GitHub Pages can't send the headers threads need
let session;
const load = async () => { for (let i = 0; ; i++) try { return await ort.InferenceSession.create(new URL('./vendor/models/tinyclip_image.onnx', import.meta.url).href, { executionProviders: ['wasm'] }); } catch (e) { if (i >= 2) throw e; await new Promise(r => setTimeout(r, 800 * (i + 1))); } };
load().then(s => { session = s; postMessage({ ready: true }); }).catch(e => postMessage({ failed: String(e) }));
onmessage = async e => {
  const { id, px } = e.data;
  try {
    const f = new Float32Array(3 * N); for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) f[c * N + i] = (px[i * 4 + c] / 255 - M[c]) / D[c];
    const o = (await session.run({ pixel_values: new ort.Tensor('float32', f, [1, 3, 224, 224]) })).image_embeds.data, l = Math.hypot(...o);
    postMessage({ id, v: Float32Array.from(o, x => x / l) });
  } catch (err) { postMessage({ id, error: String(err) }); }
};
