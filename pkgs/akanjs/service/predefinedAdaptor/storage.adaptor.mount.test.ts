import { afterAll, expect, mock, test } from "bun:test";
import * as fs from "node:fs/promises";
import { dirname, resolve } from "node:path";

const real = { ...fs };
// Every folder is a mount of its own: the kernel refuses a rename out of the root's folder with EXDEV.
mock.module("node:fs/promises", () => ({
  ...real,
  rename: async (from: string, to: string) => {
    if (dirname(dirname(from)) !== resolve(dirname(to))) throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
    await real.rename(from, to);
  },
}));
const { BlobStorage } = await import("./storage.adaptor");

const root = resolve(Bun.env.TMPDIR ?? "/tmp", `blob-storage-${crypto.randomUUID()}`);
afterAll(async () => {
  await Bun.$`rm -rf ${root}`.quiet();
});

test("a file reaches a folder that is a mount of its own, and a copy that breaks off leaves the one there", async () => {
  const target = `${root}/mounted/a.txt`;
  await BlobStorage.writeWhole(root, target, async (partPath) => await Bun.write(partPath, "good"));
  expect(await Bun.file(target).text()).toBe("good");

  const lost = BlobStorage.writeWhole(root, target, async (partPath) => {
    await Bun.write(partPath, "gone");
    await real.rm(partPath);
  });
  await expect(lost).rejects.toThrow();
  expect(await Bun.file(target).text()).toBe("good");
  expect([await real.readdir(`${root}/.uploading`), await real.readdir(`${root}/mounted/.uploading`)]).toEqual([
    [],
    [],
  ]);
});
