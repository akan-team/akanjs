import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** Writes the mirror of today's docs pages for `DocCorpus` to read: git holds none. */
export const writeDocCorpus = async () => {
  const appDir = await mkdtemp(path.join(tmpdir(), "akan-doc-corpus-"));
  const script = path.join(import.meta.dir, "../script/generateLlms.ts");
  const writing = Bun.spawn([process.execPath, script, "--out", path.join(appDir, "public")], {
    stdout: "ignore",
    stderr: "pipe",
  });
  const said = await new Response(writing.stderr).text();
  if (await writing.exited) throw new Error(`generateLlms.ts failed: ${said}`);
  process.env.AKAN_APP_DIR = appDir;
  return { appDir, remove: async () => await rm(appDir, { recursive: true, force: true }) };
};
