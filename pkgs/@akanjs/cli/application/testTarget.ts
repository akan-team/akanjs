import { readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { AkanWorkers } from "@akanjs/devkit/akanConfig";
import type { Exec } from "@akanjs/devkit/command";
import { AppExecutor, LibExecutor, PkgExecutor, SysExecutor } from "@akanjs/devkit/executors";
import { LibSource } from "@akanjs/devkit/workspace/libSource";
import { Logger } from "akanjs/common";

const testFileName = /[._](test|spec)\.[cm]?[jt]sx?$/i;
const drawnTestName = /\.ui\.test\.tsx?$/;
const drawnTestGlob = "**/*.ui.test.{ts,tsx}";
const drawer = "@happy-dom/global-registrator";

//? `bun test` skips a dot folder and node_modules but follows a linked folder, such as a synced `page/(libs)` link.
const hasTestFile = (dir: string, seen = new Set<string>()): boolean => {
  const real = realpathSync(dir);
  if (seen.has(real)) return false;
  seen.add(real);
  return readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const entryPath = path.join(dir, entry.name);
    const isDir =
      entry.isDirectory() || (entry.isSymbolicLink() && statSync(entryPath, { throwIfNoEntry: false })?.isDirectory());
    if (!isDir) return testFileName.test(entry.name);
    return !entry.name.startsWith(".") && entry.name !== "node_modules" && hasTestFile(entryPath, seen);
  });
};

export const testTargetOf = (exec: Exec) => {
  const root =
    exec instanceof SysExecutor || exec instanceof PkgExecutor ? exec.workspace.workspaceRoot : process.cwd();
  return { root, target: path.relative(root, exec.cwdPath).split(path.sep).join("/") };
};

export const testOwnerOf = (fromRoot: string) => {
  const [kind, first = "", second = ""] = fromRoot.split("/");
  if (kind === "apps" || kind === "libs") return first || null;
  if (kind !== "pkgs") return null;
  return (first.startsWith("@") ? second && `${first}/${second}` : first) || null;
};

export const signalTestEnv = async (exec: AppExecutor | LibExecutor, { live = false }: { live?: boolean } = {}) => {
  //? The spawned `bun test` inherits `process.env`, where the config's load left every workspace lib's workers.
  if (exec.hasScanInfo()) AkanWorkers.publish(await exec.selectWorkers());
  return {
    ...(exec instanceof AppExecutor ? await exec.getConfigPublicEnv() : {}),
    AKAN_TEST_SIGNAL: "1",
    AKAN_TEST_LIVE: live ? "1" : "0",
    AKAN_TEST_TARGET_TYPE: exec.type,
    AKAN_TEST_TARGET_NAME: exec.name,
    AKAN_TEST_LIBS: exec.getScanInfo({ allowEmpty: true })?.getLibs().join(",") ?? "",
  };
};

const canDraw = (preloadPath: string) => {
  try {
    return !!Bun.resolveSync(drawer, path.dirname(realpathSync(preloadPath)));
  } catch {
    return false;
  }
};

/**
 * The flags that leave out the drawn tests an installed library brought along, where happy-dom is missing: a workspace
 * that draws nothing of its own has no use for it, and the run would stop at the first of them.
 */
export const undrawnTestFlags = async (exec: AppExecutor | LibExecutor, preloadPath: string, testPaths: string[]) => {
  if (!(exec instanceof LibExecutor) || testPaths.some((testPath) => drawnTestName.test(testPath))) return [];
  const { length: fileNum } = [...new Bun.Glob(drawnTestGlob).scanSync({ cwd: exec.cwdPath })];
  if (!fileNum || canDraw(preloadPath) || !(await new LibSource(exec).read())) return [];
  Logger.rawLog(
    `Left out the tests of ${testTargetOf(exec).target} that draw a component (${fileNum} *.ui.test.tsx): they came with the library, and happy-dom is not installed here. To run them too: bun add -d ${drawer}`,
  );
  return ["--path-ignore-patterns", drawnTestGlob];
};

export const reportsNoTestFile = (exec: Exec) => {
  if (hasTestFile(exec.cwdPath)) return false;
  const hint =
    exec instanceof AppExecutor || exec instanceof LibExecutor
      ? " A signal test goes beside its module, as lib/<model>/<model>.signal.test.ts, and one that draws a component" +
        " beside that component, as <Component>.ui.test.tsx."
      : "";
  Logger.rawLog(`No *.test.ts or *.spec.ts file in ${testTargetOf(exec).target}, so no test ran.${hint}`);
  return true;
};
