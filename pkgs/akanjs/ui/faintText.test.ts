import { expect, test } from "bun:test";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const ornaments = ["ui/Empty.tsx text-foreground/35"];

test("nothing in the components is fainter than text-foreground/60, the last step with 4.5:1 in both default themes", async () => {
  const faint: string[] = [];
  for (const file of new Bun.Glob("{ui,webkit}/**/*.{ts,tsx}").scanSync({ cwd: root })) {
    if (/\.(test|fixture)\.tsx?$/.test(file)) continue;
    const source = await Bun.file(path.join(root, file)).text();
    for (const [found, share] of source.matchAll(/text-(?:\w+-)?foreground\/(\d+)/g))
      if (Number(share) < 60) faint.push(`${file.replaceAll(path.sep, "/")} ${found}`);
  }
  expect(faint).toEqual(ornaments);
});
