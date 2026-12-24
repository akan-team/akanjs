import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "./testFolders";

const names = ["TMPDIR", "TMP", "TEMP"] as const;
const useTemp = (dir: string) => {
  for (const name of names) process.env[name] = dir;
};
//? What `akan test` calls the folder it gives a run: short, for a socket's path under it, and swept when a kill left one.
const prefix = "akt";
const [pid, outer] = process.env.AKAN_TEST_TEMP_BASE?.split("\n") ?? [];
//? The files of one `bun test` share this process's env, so the folder named there may be the last file's, now gone.
const base = outer && pid === String(process.pid) ? outer : tmpdir();
if (!path.basename(base).startsWith(`${prefix}-`)) {
  process.env.AKAN_TEST_TEMP_BASE = `${process.pid}\n${base}`;
  useTemp(base);
  useTemp(TestFolders.make(prefix).dir);
}
