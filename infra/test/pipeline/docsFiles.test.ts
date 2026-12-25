import { expect, test } from "bun:test";
import path from "node:path";

const root = path.join(import.meta.dir, "../../..");

test("the deploy writes the docs site's search index and llms mirror before the build copies public/", async () => {
  const jenkinsfile = await Bun.file(path.join(root, "Jenkinsfile")).text();
  const written = jenkinsfile.indexOf("bun run docs:files");
  expect(written).toBeGreaterThan(jenkinsfile.indexOf("bun install"));
  expect(written).toBeLessThan(jenkinsfile.indexOf("bun run runAkan build"));

  const { scripts } = (await Bun.file(path.join(root, "package.json")).json()) as { scripts: Record<string, string> };
  for (const script of ["generateLlms.ts", "generateDocsSearch.ts"])
    expect(scripts["docs:files"]).toContain(`apps/akan/script/${script}`);
});
