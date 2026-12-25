import { codeCoverageForFile, drainMicrotasks } from "bun:jsc";
import { mkdirSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector";
import path from "node:path";
import { fileURLToPath } from "node:url";

//? Left out of Bun's types. It answers with the row the text reporter prints: the file, two shares, the lines not run.
declare module "bun:jsc" {
  export const codeCoverageForFile: (file: string) => unknown;
}

//? `bun test --coverage` measures its own process alone. CI names this file in BUN_OPTIONS, which every bun a test starts
//? inherits, and the folder to write to in CHILD_COVERAGE_DIR: one file for each child, of the lines it did not run.
//? No AKAN_ in its name, since tests keep those from what they start.
const out = process.env.CHILD_COVERAGE_DIR;
const root = path.resolve(import.meta.dir, "../../..");

const isSource = (file: string) => /^(pkgs|libs|infra)\//.test(file) && !/(^|\/)(node_modules|dist)\//.test(file);

const missedLines = (session: Session) => {
  const missed: { [file: string]: string } = {};
  session.post("Profiler.takePreciseCoverage", (_, { result }) => {
    for (const { url } of result) {
      if (!url.startsWith("file:")) continue;
      const filePath = fileURLToPath(url);
      const file = path.relative(root, filePath).replaceAll(path.sep, "/");
      if (!isSource(file) || filePath === import.meta.path) continue;
      const row = String(codeCoverageForFile(filePath));
      missed[file] = row.slice(row.lastIndexOf("|") + 1).trim();
    }
  });
  //? The callback is a microtask, and none runs once the process is in its exit event.
  drainMicrotasks();
  return missed;
};

//? `bun test` measures itself, and what the built `akan test` runs before it starts one is no test's doing.
const isRunner = /\.(test|spec)\.tsx?$/.test(Bun.main) || Bun.main.startsWith(path.join(root, "dist") + path.sep);

if (out && !isRunner) {
  const session = new Session();
  session.connect();
  session.post("Profiler.enable");
  session.post("Profiler.startPreciseCoverage", { callCount: false, detailed: true });
  const write = () => {
    const missed = missedLines(session);
    if (!Object.keys(missed).length) return;
    const text = JSON.stringify(missed);
    mkdirSync(out, { recursive: true });
    //? Named by what it holds, so the hundred children that ran the same lines leave one file.
    writeFileSync(path.join(out, `${Bun.hash(text).toString(36)}.json`), text);
  };
  process.on("exit", write);
  //? A signal nobody listens to ends a process without its exit event. First in line, this leaves before the others are
  //? told: one that ends the process only when nobody else listens would wait for this one, and this one for it.
  process.once("SIGTERM", () => {
    write();
    if (process.listenerCount("SIGTERM") === 0) process.kill(process.pid, "SIGTERM");
  });
}
