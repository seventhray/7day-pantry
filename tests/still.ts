import type { ElementHandle } from "puppeteer-core";
/** Where a thing is once it has stopped moving: a sheet that is still sliding up would be pressed beside it. */
export async function still(e: ElementHandle | null) {
  let at = await e!.boundingBox();
  for (let same = 0, i = 0; same < 3 && i < 100; i++) {
    await new Promise(r => setTimeout(r, 40));
    const now = await e!.boundingBox();
    same = at && now && at.x === now.x && at.y === now.y ? same + 1 : 0;
    at = now;
  }
  return at!;
}
