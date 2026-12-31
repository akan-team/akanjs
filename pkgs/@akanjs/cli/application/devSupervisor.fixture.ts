import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import type { DevSupervisorView } from "./devSupervisor";

export type SupervisorScenario =
  | "restart"
  | "restartTwice"
  | "restartThenQuit"
  | "restartQueued"
  | "restartWedged"
  | "shareEnds"
  | "oneRunsAlready"
  | "oneIsTakenOver";

export interface SupervisorOutcome {
  running: { [app: string]: number };
  left: number;
  exitCodes: (number | null)[];
  shareUrls: (string | null)[];
  notes: string[];
  logs: string[];
  readyLines: boolean[];
}

const [, , command = "", name = ""] = process.argv;
const root = process.cwd();
const pidsFile = path.join(root, "pids");

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const beatOf = (pid: number | string) => path.join(root, `beat-${pid}`);

//? Windows gives the number of an ended process to the next one, so a live number alone may be a stranger's.
const childrenAlive = async (watchedMs: number) => {
  const since = Date.now();
  await Bun.sleep(watchedMs);
  return readFileSync(pidsFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" ") as [string, string])
    .filter(([, pid]) => isAlive(Number(pid)) && statSync(beatOf(pid)).mtimeMs >= since);
};

//? The supervisor starts its own entry file for each app, so this file is both the session and the app it runs.
const runApp = () => {
  writeFileSync(beatOf(process.pid), "");
  appendFileSync(pidsFile, `${name} ${process.pid}\n`);
  if (process.env.WEDGED) process.on("SIGTERM", () => undefined);
  setInterval(() => writeFileSync(beatOf(process.pid), ""), 50);
  setTimeout(() => {
    process.send?.({ app: name, state: "ready" });
    process.send?.({ app: name, booted: true });
  }, 100);
};

const runSession = async (scenario: SupervisorScenario) => {
  const [{ DevSupervisor }, { DevShares }] = await Promise.all([import("./devSupervisor"), import("./devShares")]);
  if (scenario === "restartWedged") {
    process.env.WEDGED = "1";
    Object.defineProperty(DevSupervisor, "shutdownGraceMs", { value: 500 });
  }
  const appOf = (app: string) => ({ name: app, workspace: { workspaceRoot: root }, getDevPort: async () => 9_990 });
  const oneRuns = scenario === "oneRunsAlready" || scenario === "oneIsTakenOver";
  const names = scenario === "restartQueued" || oneRuns ? ["one", "two"] : ["one"];
  const runtimeOf = (app: string) => path.join(root, "local/apps", app, "runtime");
  let otherSession: Bun.Server<undefined> | undefined;
  if (oneRuns) {
    otherSession = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.json({ status: "running", pid: 4242, appName: "one", workspaceRoot: root }),
    });
    for (const app of names) await Bun.write(path.join(runtimeOf(app), "dev.log"), `the last session of ${app}`);
    await Bun.write(path.join(runtimeOf("one"), "dev.port"), String(otherSession.port));
  }
  const apps = names.map((app) => appOf(app) as unknown as App);
  const { promise: quit, resolve: pressQuit } = Promise.withResolvers<void>();
  const { promise: isReady, resolve: ready } = Promise.withResolvers<void>();
  const shares = new DevShares();
  if (scenario === "shareEnds") shares.add("one", "https://one.tunnel.example");
  const shareUrls: (string | null)[] = [];
  const notes: string[] = [];
  const view: DevSupervisorView = {
    onOutput: () => undefined,
    onNote: (text) => notes.push(text),
    onStatus: (statuses) => {
      const shareUrl = statuses[0]?.shareUrl ?? null;
      if (shareUrls.at(-1) !== shareUrl) shareUrls.push(shareUrl);
      if (scenario === "restartQueued" || statuses.some(({ state }) => state === "ready")) ready();
    },
    waitForExit: async () => await quit,
  };
  const supervisor = new DevSupervisor({ apps, mode: "stream", concurrency: 1, write: false, shares });
  const session = supervisor.run(view);
  await isReady;
  const running: SupervisorOutcome["running"] = {};
  const count = async () => {
    for (const [app] of await childrenAlive(1_500)) running[app] = (running[app] ?? 0) + 1;
  };
  if (scenario === "restartQueued") await supervisor.restart("two");
  else if (scenario === "restartTwice") await Promise.all([supervisor.restart("one"), supervisor.restart("one")]);
  else if (scenario === "restartThenQuit") void supervisor.restart("one");
  else if (scenario === "shareEnds") shares.ended("one", "Tunnel closed by the gateway: expired");
  else {
    if (scenario === "oneIsTakenOver") await otherSession?.stop(true);
    await supervisor.restart("one");
  }
  if (scenario !== "restartThenQuit") await count();
  pressQuit();
  await session;
  const left = await childrenAlive(500);
  const outcome: SupervisorOutcome = {
    running,
    left: left.length,
    exitCodes: supervisor.statuses.map(({ exitCode }) => exitCode),
    shareUrls,
    notes,
    logs: names.map((app) => readFileSync(path.join(runtimeOf(app), "dev.log"), "utf8").split("\n")[0] ?? ""),
    readyLines: names.map((app) =>
      /one ready|two ready/.test(readFileSync(path.join(runtimeOf(app), "dev.log"), "utf8")),
    ),
  };
  for (const [, pid] of left) process.kill(Number(pid), "SIGKILL");
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
  process.exit(0);
};

if (command === "start") runApp();
else if (import.meta.main) await runSession(command as SupervisorScenario);
