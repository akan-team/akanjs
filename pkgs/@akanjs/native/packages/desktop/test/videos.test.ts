import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const script = readFileSync(join(import.meta.dir, "../../../native/desktop/src/linux/videos.js"), "utf8");

test("a page that leaves stops the camera its videos show, whatever else they play", () => {
  const stopped: string[] = [];
  const stream = (...names: string[]) => ({
    getTracks: () => names.map((name) => ({ stop: () => stopped.push(name) })),
  });
  const videos = [{ srcObject: null }, { srcObject: stream("picture", "sound") }, { srcObject: { sourceBuffers: [] } }];
  const page = new EventTarget();
  new Function("addEventListener", "document", script)(page.addEventListener.bind(page), {
    querySelectorAll: () => videos,
  });
  expect(stopped).toEqual([]);
  page.dispatchEvent(new Event("pagehide"));
  expect(stopped).toEqual(["picture", "sound"]);
});
