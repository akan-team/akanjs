import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ownerEnvName = "AKAN_TEST_DATA_OWNER";
const dirsUnder = (dir: string): Record<string, string> => ({
  AKAN_SQLITE_DIR: dir,
  AKAN_RUNTIME_DIR: path.join(dir, "runtime"),
});

/** The folder a test process keeps its app's local data in, never the `local/apps/<app>` a developer's server uses. */
export class TestDataDir {
  /** A new folder, over whatever the shell or the last test file named; the returned function removes it. */
  static open() {
    return TestDataDir.#take(Object.keys(dirsUnder("")));
  }

  /** One folder for this process, for what nobody chose for it: a server a test starts inherits that test's own. */
  static ensure() {
    const [pid, inherited] = process.env[ownerEnvName]?.split("\n") ?? [];
    if (inherited && pid === String(process.pid)) return;
    const theirs = inherited ? dirsUnder(inherited) : {};
    const unchosen = Object.keys(dirsUnder("")).filter(
      (name) => !process.env[name] || process.env[name] === theirs[name],
    );
    if (unchosen.length) process.once("exit", TestDataDir.#take(unchosen));
  }

  static #take(names: string[]) {
    const dir = mkdtempSync(path.join(tmpdir(), "akan-data-"));
    const dirs = dirsUnder(dir);
    for (const name of names) process.env[name] = dirs[name];
    process.env[ownerEnvName] = `${process.pid}\n${dir}`;
    return () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
