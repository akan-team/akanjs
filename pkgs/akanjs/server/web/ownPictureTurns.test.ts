import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { ImageOptimizer } from "./imageOptimizer";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("the pictures an app ships beside its limit for remote ones", () => {
  let root: string;
  const names = Array.from({ length: 8 }, (_, n) => `hero-${n}.jpg`);
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "own-picture-turns-"));
    const hero = await new Bun.Image(onePixelPng).resize(2_000).jpeg({ quality: 90 }).bytes();
    for (const name of names) await Bun.write(path.join(root, "public", name), hero);
  });
  afterAll(() => TestFolders.remove(root));

  test("are shrunk as many at once as maxConcurrency says, however small a remote one may be", async () => {
    const [running, most] = [new Set<object>(), { count: 0 }];
    const toBuffer = Bun.Image.prototype.toBuffer;
    const shrunk = spyOn(Bun.Image.prototype, "toBuffer").mockImplementation(async function (this: Bun.Image) {
      running.add(this);
      most.count = Math.max(most.count, running.size);
      return await toBuffer.call(this).finally(() => running.delete(this));
    });
    try {
      const { size } = Bun.file(path.join(root, "public", names[0] ?? ""));
      const optimizer = new ImageOptimizer({
        publicDir: path.join(root, "public"),
        cacheDir: path.join(root, "cache"),
        prodMode: true,
        config: { maxConcurrency: 4, maxRemoteBytes: Math.floor(size / 4) },
      });
      const ask = async (name: string) => {
        const query = new URLSearchParams({ url: `/${name}`, w: "640", q: "75" });
        return (await optimizer.handle(new Request(`http://app.test/_akan/image?${query}`))).status;
      };
      expect(new Set(await Promise.all(names.map(ask)))).toEqual(new Set([200]));
      expect(most.count).toBe(4);
    } finally {
      shrunk.mockRestore();
    }
  });
});
