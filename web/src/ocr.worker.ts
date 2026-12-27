// Reading a receipt's text on the phone itself: the server's two models (ocr/), run here by ONNX Runtime, away from the
// screen's own thread. The models come from our own server once and stay on the phone.
import * as ort from "onnxruntime-web/wasm";
import loaderUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import {
  LINE_H,
  boxesOf,
  cutOut,
  flatWidth,
  fromTheRight,
  inScript,
  slantOf,
  wordsOf,
  type Ask,
  type Picture,
  type Quad,
  type Told,
} from "../../shared/ocr-steps.ts";
import type { Script } from "../../shared/reader-files.ts";
import type { Ocr } from "../../shared/receipt-ocr.ts";

const tell = (t: Told) => postMessage(t);
// Two lines at a time, no wider than they are: on one core a third faster than the server's six at 320 and more, with
// the same prices.
const MAX_SIDE = 2000,
  SURE = 0.5,
  BATCH = 2,
  NARROW = 64,
  TRIED = 8; // so many lines tell whether a receipt is in the script of the other reader

ort.env.wasm.wasmPaths = { mjs: new URL(loaderUrl, location.origin).href };
// Several cores only where the page is walled off from other sites (gateway/files.ts sends that to phones in an
// encrypted household).
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))
  : 1;

/** A file kept on the phone after the first time (sw.ts leaves this store alone). */
async function kept(url: string, progress: (part: number) => void): Promise<ArrayBuffer> {
  const store = await caches.open("ocr-models").catch(() => null),
    had = await store?.match(url).catch(() => undefined);
  if (had) return had.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`no model: ${r.status}`);
  const size = Number(r.headers.get("content-length")) || 0,
    parts: Uint8Array[] = [];
  let n = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    progress(size ? Math.min(1, n / size) : 0);
  }
  const all = await new Blob(parts as BlobPart[]).arrayBuffer();
  await store?.put(url, new Response(all.slice(0))).catch(() => {}); // no room: fetched again next time
  return all;
}
/** One that reads letters, started when it is first needed: a device with two of them mostly uses one. */
type Reader = { script?: Script; chars: string[]; start: () => Promise<ort.InferenceSession> };
let ready: Promise<{ find: ort.InferenceSession; own: Reader; also?: Reader }> | null = null;
const load = (from: Ask["models"]) =>
  (ready ??= (async () => {
    const list = async (url: string) => JSON.parse(new TextDecoder().decode(await kept(url, () => {}))) as string[];
    const chars = await list(from.chars);
    // The program that runs the models, then the two models: about 15, 10 and 21 MB.
    const step = (at: number, size: number) => (p: number) => tell({ step: "models", part: at + p * size });
    ort.env.wasm.wasmBinary = await kept(`/ocr-models/ort-${ort.env.versions.web}.wasm`, step(0, 0.32));
    const find = await kept(from.find, step(0.32, 0.22)),
      read = await kept(from.read, step(0.54, 0.46));
    const o: ort.InferenceSession.SessionOptions = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    const reader = (model: ArrayBuffer, chars: string[], script?: Script): Reader => {
      let started: Promise<ort.InferenceSession> | undefined;
      return { script, chars, start: () => (started ??= ort.InferenceSession.create(model, o)) };
    };
    const { also } = from;
    return {
      find: await ort.InferenceSession.create(find, o),
      own: reader(read, chars),
      ...(also ? { also: reader(await kept(also.read, () => {}), await list(also.chars), also.script) } : {}),
    };
  })());

function drawn(from: CanvasImageSource, w: number, h: number, turn = 0): Picture {
  const c = new OffscreenCanvas(turn % 2 ? h : w, turn % 2 ? w : h),
    g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.translate(c.width / 2, c.height / 2);
  g.rotate((turn * Math.PI) / 2);
  g.drawImage(from, -w / 2, -h / 2, w, h);
  return g.getImageData(0, 0, c.width, c.height);
}

async function look(
  m: NonNullable<Awaited<typeof ready>>,
  bmp: ImageBitmap,
  w: number,
  h: number,
  turn: number,
  side: number,
  progress: (p: number) => void,
) {
  const t0 = performance.now(),
    pic = drawn(bmp, w, h, turn),
    s = Math.min(1, side / Math.max(w, h)),
    of32 = (n: number) => Math.max(32, Math.round((n * s) / 32) * 32);
  const small = drawn(
      bmp,
      turn % 2 ? of32(pic.height) : of32(pic.width),
      turn % 2 ? of32(pic.width) : of32(pic.height),
      turn,
    ),
    n = small.width * small.height,
    x = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    x[i] = small.data[i * 4 + 2]! / 127.5 - 1;
    x[i + n] = small.data[i * 4 + 1]! / 127.5 - 1;
    x[i + 2 * n] = small.data[i * 4]! / 127.5 - 1;
  }
  const map = (
    await m.find.run({ [m.find.inputNames[0]!]: new ort.Tensor("float32", x, [1, 3, small.height, small.width]) })
  )[m.find.outputNames[0]!]!;
  const boxes = boxesOf(map.data as Float32Array, small.width, small.height, pic.width, pic.height);
  map.dispose();
  const t1 = performance.now(),
    lines: { q: Quad; text: string; conf: number }[] = [];
  const flat = boxes.map(q => ({ q, ...flatWidth(q) })).sort((a, b) => a.width - b.width);
  const read = async (by: Reader, part: typeof flat) => {
    const m = await by.start(),
      full = Math.max(NARROW, ...part.map(b => b.width)),
      plane = 3 * LINE_H * full,
      batch = new Float32Array(part.length * plane);
    part.forEach((b, k) => cutOut(pic, b.q, b.onEnd, batch, k * plane, Math.min(b.width, full), full));
    const got = (await m.run({ [m.inputNames[0]!]: new ort.Tensor("float32", batch, [part.length, 3, LINE_H, full]) }))[
        m.outputNames[0]!
      ]!,
      [, steps, letters] = got.dims as [number, number, number],
      p = got.data as Float32Array;
    const said = part.flatMap((b, k) => {
      const { text, conf } = wordsOf(p, k * steps * letters, steps, letters, by.chars);
      return text.trim() && conf >= SURE
        ? [{ q: b.q, text: by.script === "Arab" ? fromTheRight(text) : text, conf }]
        : [];
    });
    got.dispose();
    return said;
  };
  let by = m.own;
  if (m.also) {
    // The widest lines are the likeliest to have words.
    const some: string[] = [];
    for (const b of flat.slice(-TRIED)) some.push(...(await read(m.also, [b])).map(l => l.text));
    if (inScript(m.also.script!, some)) by = m.also;
  }
  for (let i = 0; i < flat.length; i += BATCH) {
    lines.push(...(await read(by, flat.slice(i, i + BATCH))));
    progress(Math.min(1, (i + BATCH) / flat.length));
  }
  const long = lines.filter(l => l.text.length >= 4),
    sure = long.length ? long.reduce((a, l) => a + l.conf, 0) / long.length : 0;
  const tall = long.filter(
    ({ q }) =>
      Math.max(...q.map(p => p[1])) - Math.min(...q.map(p => p[1])) >
      Math.max(...q.map(p => p[0])) - Math.min(...q.map(p => p[0])),
  ).length;
  const ocr: Ocr = {
    width: pic.width,
    height: pic.height,
    lines: lines
      .sort((a, b) => a.q[0][1] - b.q[0][1])
      .map(({ q, text, conf }) => ({
        text,
        conf: Math.round(conf * 1000) / 1000,
        ...slantOf(q),
        box: [
          Math.min(...q.map(p => p[0])),
          Math.min(...q.map(p => p[1])),
          Math.max(...q.map(p => p[0])),
          Math.max(...q.map(p => p[1])),
        ],
      })),
  };
  return {
    ocr,
    sure,
    onEnd: long.length > 0 && tall * 2 > long.length,
    findMs: t1 - t0,
    readMs: performance.now() - t1,
  };
}

self.onmessage = async (e: MessageEvent<Ask>) => {
  try {
    const t0 = performance.now(),
      m = await load(e.data.models),
      loadMs = performance.now() - t0;
    tell({ step: "reading", part: 0 });
    const bmp = await createImageBitmap(e.data.photo),
      s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height)),
      w = Math.round(bmp.width * s),
      h = Math.round(bmp.height * s);
    // Small print is read again larger than the photo is.
    const { side, turn: again } = e.data,
      up = again === undefined ? 1 : Math.max(1, side / Math.max(w, h)),
      at = (turn: number) =>
        look(m, bmp, Math.round(w * up), Math.round(h * up), turn, side, part => tell({ step: "reading", part }));
    // As the server does: a photo on its side or upside down is read again, turned.
    let turned = again ?? 0,
      best = await at(turned);
    let findMs = best.findMs,
      readMs = best.readMs;
    if (again === undefined && (best.onEnd || best.sure < 0.8))
      for (const turn of best.onEnd ? [1, 3] : [2]) {
        const next = await at(turn);
        findMs += next.findMs;
        readMs += next.readMs;
        if (!next.onEnd && (best.onEnd || next.sure > best.sure)) {
          best = next;
          turned = turn;
        }
        if (next.sure >= 0.9 && !next.onEnd) break;
      }
    tell({ ocr: best.ocr, turn: turned, loadMs, findMs, readMs, threads: ort.env.wasm.numThreads ?? 1 });
  } catch (err) {
    ready = null;
    tell({ error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
  }
};
