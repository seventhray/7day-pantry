// What a device needs to read receipts itself (web/src/ocr.worker.ts): two models, the characters they know, and the
// program that runs them. Fetched once into .tools/ocr-models and checked against their SHA-256. The gateway serves them.
//   node scripts/receipt-models.ts      npm run setup and scripts/deploy.sh do this too
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MODELS, ROOT } from "../gateway/settings.ts";
import { MODEL, SCRIPTS, scriptFiles, type Script } from "../shared/reader-files.ts";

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
// The readers of other scripts: PP-OCRv5 mobile, the same way, under the same license. "ml" is "read" trained further by
// 7day Pantry for Malayalam.
const FOR_SCRIPTS: Record<(typeof SCRIPTS)[Script], string> = {
  arabic: "c1192e632d0baa9146ae5b756a0e635e3dc63c1733737ebfd1629e87144e9295",
  cyrillic: "90f761b4bfcce0c8c561c0cb5c887b0971d3ec01c32164bdf7374a35b0982711",
  devanagari: "d6f0a906580e3fa6b324a318718f1f31f268b6ea8ef985f91c2012a37f52c91e",
  el: "b4368bccd557123c702b7549fee6cd1e94b581337d1c9b65310f109131542b7f",
  korean: "cd6e2ea50f6943ca7271eb8c56a877a5a90720b7047fe9c41a2e541a25773c9b",
  ml: "0b9c6e8508ead4e2e9eb39ffbe6b24c5229d0234995375d0d7a3e0e3466d4d98",
  ta: "a42448808b7dea87597336f12438935f40353f1949e8360acd9e06b4da21bfe1",
  te: "a3690451b50028a09a3316a1274f7c05728151ea3f8fd392696397a7fefcbd92",
  th: "de541dd83161c241ff426f7ecfd602a0ba77d686cf3ab9a6c255ea82fd08006e",
};
const sumOf = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
/** Whole or not at all: a file is under its name only once it is complete. */
function put(file: string, bytes: Buffer | string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.half`, bytes);
  fs.renameSync(`${file}.half`, file);
}

async function model([from, sum]: readonly [string, string], file: string): Promise<Buffer> {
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
  /** A reader, and beside it the characters it knows. */
  const reader = async (from: readonly [string, string], files: { read: string; chars: string }, most: number) => {
    const chars = noteOf(await model(from, path.join(to, files.read)), "character")?.split("\n"),
      list = path.join(to, files.chars);
    if (!chars || chars.length < most) throw new Error("The receipt model doesn't say which characters it knows.");
    if (!fs.existsSync(list)) put(list, JSON.stringify(chars));
  };
  await Promise.all([
    model(FILES.find, path.join(to, MODEL.find)),
    reader(FILES.read, MODEL, 1000),
    ...(Object.keys(SCRIPTS) as Script[]).map(s =>
      reader(
        [
          s === "Mlym"
            ? `https://7daypantry.com/ocr-models/${scriptFiles(s).read}`
            : `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/${SCRIPTS[s]}_PP-OCRv5_rec_mobile.onnx`,
          FOR_SCRIPTS[SCRIPTS[s]],
        ],
        scriptFiles(s),
        200,
      ),
    ),
  ]);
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
