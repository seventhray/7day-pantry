// What a device needs to read receipts itself (web/src/ocr.worker.ts): two models, the characters they know, and the
// program that runs them. Fetched once into .tools/ocr-models and checked against their SHA-256. The gateway serves them.
//   node scripts/receipt-models.ts      npm run setup and scripts/deploy.sh do this too
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MODELS, ROOT } from "../gateway/settings.ts";
import { MODEL } from "../shared/reader-files.ts";

// PP-OCRv6 small, as RapidOCR gives them out: the ones ocr/ reads with. "read" is trained further by 7day Pantry on
// made-up receipt lines, faint ones among them, and is under the same license (Apache-2.0).
const FILES = {
  find: [
    "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_small.onnx",
    "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
  ],
  read: [
    `https://7daypantry.com/ocr-models/${MODEL.read}`,
    "8ba0b7e27cae553f57ae015c21e47a953295896a1ee2ed8767b98f1ca7e87775",
  ],
} as const;
const sumOf = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
/** Whole or not at all: a file is under its name only once it is complete. */
function put(file: string, bytes: Buffer | string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.half`, bytes);
  fs.renameSync(`${file}.half`, file);
}

async function model(name: keyof typeof FILES, to: string): Promise<Buffer> {
  const [from, sum] = FILES[name],
    file = path.join(to, MODEL[name]);
  if (fs.existsSync(file)) {
    const there = fs.readFileSync(file);
    if (sumOf(there) === sum) return there;
  }
  const r = await fetch(from, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`Couldn't download a receipt model: ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (sumOf(bytes) !== sum) throw new Error("A receipt model isn't the expected file. Try again.");
  put(file, bytes);
  return bytes;
}

/**
 * A note the model carries under a name. An ONNX file is a protobuf message: fields one after another, each with its
 * number and kind. The notes are field 14, and in each of them 1 is the name and 2 the text.
 */
export function noteOf(onnx: Buffer, name: string): string | undefined {
  function* fields(b: Buffer): Generator<[number, Buffer]> {
    let at = 0;
    const number = () => {
      let n = 0,
        by = 1,
        byte: number;
      do {
        byte = b[at++]!;
        n += (byte & 127) * by;
        by *= 128;
      } while (byte > 127);
      return n;
    };
    while (at < b.length) {
      const tag = number(),
        kind = tag & 7;
      if (kind === 0) number();
      else if (kind === 1 || kind === 5) at += kind === 1 ? 8 : 4;
      else if (kind === 2) {
        const long = number();
        yield [tag >>> 3, b.subarray(at, at + long)];
        at += long;
      } else throw new Error("This isn't an ONNX model.");
    }
  }
  for (const [field, note] of fields(onnx)) {
    if (field !== 14) continue;
    const said = new Map(fields(note));
    if (said.get(1)?.toString() === name) return said.get(2)?.toString();
  }
}

export async function receiptModels(to = MODELS) {
  const [, read] = await Promise.all([model("find", to), model("read", to)]),
    list = path.join(to, MODEL.chars);
  const chars = noteOf(read, "character")?.split("\n");
  if (!chars || chars.length < 1000) throw new Error("The receipt model doesn't say which characters it knows.");
  if (!fs.existsSync(list)) put(list, JSON.stringify(chars));
  const ort = path.dirname(createRequire(path.join(ROOT, "web/package.json")).resolve("onnxruntime-web")),
    { version } = JSON.parse(fs.readFileSync(path.join(ort, "../package.json"), "utf8")) as { version: string },
    program = path.join(to, `ort-${version}.wasm`);
  if (!fs.existsSync(program)) put(program, fs.readFileSync(path.join(ort, "ort-wasm-simd-threaded.wasm")));
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename)
  await receiptModels().catch(e => {
    console.error(`No receipt models: ${e.message}`);
    process.exit(1);
  });
