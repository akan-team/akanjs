import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

isolateEnv({ GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_GLOBAL: "/dev/null" });
const makeTempRoot = tempDirs("akan-code-undo-");

export const large = "x".repeat(CodeSnapshotStore.maxUntrackedBytes + 1);

/** A committed folder, a store that watches it, and the hands of an agent and of a person in it. */
export const snapshotSession = async () => {
  const root = await makeTempRoot();
  const at = (file: string) => path.join(root, "work", file);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  };
  const read = (file: string) => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : undefined);
  const git = (...args: string[]) => {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
    const { exitCode, stdout, stderr } = Bun.spawnSync(["git", ...identity, ...args], {
      cwd: at("."),
      env: process.env,
    });
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr.toString()}`);
    return stdout.toString();
  };
  write(".gitignore", ".env\nlocal/\n");
  const committed = ["agent.ts", "mine.ts", "both.ts", "old.ts"];
  for (const file of committed) write(file, "first\n");
  //? Older than git's index, as in any workspace: the store then takes git's word for them, and has no copy of its own.
  for (const file of [".gitignore", ...committed]) utimesSync(at(file), 1_700_000_000, 1_700_000_000);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "first");
  const stores = path.join(root, "stores");
  const store = new CodeSnapshotStore(at("."), stores);
  const edit = (file: string, text: string) => {
    const written = store.watchFile(at(file));
    write(file, text);
    written();
  };
  const watched = async (isCheck: boolean, run: () => unknown) => {
    const ended = await store.watchCommand({ isCheck });
    await run();
    await ended();
  };
  const command = (run: () => unknown) => watched(false, run);
  const check = (run: () => unknown) => watched(true, run);
  return { at, write, read, edit, command, check, git, store, stores };
};
