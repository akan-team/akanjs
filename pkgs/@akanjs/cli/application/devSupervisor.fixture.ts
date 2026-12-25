import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import type { DevSupervisorView } from "./devSupervisor";

export type SupervisorScenario = "restart" | "restartTwice" | "restartThenQuit" | "restartQueued" | "restartWedged";

export interface SupervisorOutcome {
  /** Children alive once the scenario had acted, by app. */
  running: { [app: string]: number };
  /** Children alive once the session had ended. */
  left: number;
  exitCodes: (number | null)[];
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

const childrenAlive = () =>
  readFileSync(pidsFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" ") as [string, string])
    .filter(([, pid]) => isAlive(Number(pid)));

//? The supervisor starts its own entry file for each app, so this file is both the session and the app it runs.
const runApp = () => {
  appendFileSync(pidsFile, `${name} ${process.pid}\n`);
  if (process.env.WEDGED) process.on("SIGTERM", () => undefined);
  setInterval(() => undefined, 1_000);
  setTimeout(() => {
    process.send?.({ app: name, state: "ready" });
    process.send?.({ app: name, booted: true });
  }, 100);
};

const runSession = async (scenario: SupervisorScenario) => {
  const { DevSupervisor } = await import("./devSupervisor");
  if (scenario === "restartWedged") {
    process.env.WEDGED = "1";
    Object.defineProperty(DevSupervisor, "shutdownGraceMs", { value: 500 });
  }
  const appOf = (app: string) => ({ name: app, workspace: { workspaceRoot: root }, getDevPort: async () => 9_990 });
  const apps = (scenario === "restartQueued" ? ["one", "two"] : ["one"]).map((app) => appOf(app) as unknown as App);
  const { promise: quit, resolve: pressQuit } = Promise.withResolvers<void>();
  const { promise: isReady, resolve: ready } = Promise.withResolvers<void>();
  const view: DevSupervisorView = {
    onOutput: () => undefined,
    onNote: () => undefined,
    onStatus: (statuses) => {
      if (scenario === "restartQueued" || statuses.some(({ state }) => state === "ready")) ready();
    },
    waitForExit: async () => await quit,
  };
  const supervisor = new DevSupervisor({ apps, mode: "stream", concurrency: 1, write: false });
  const session = supervisor.run(view);
  await isReady;
  const running: SupervisorOutcome["running"] = {};
  const count = async () => {
    await Bun.sleep(1_500);
    for (const [app] of childrenAlive()) running[app] = (running[app] ?? 0) + 1;
  };
  if (scenario === "restartQueued") await supervisor.restart("two");
  else if (scenario === "restartTwice") await Promise.all([supervisor.restart("one"), supervisor.restart("one")]);
  else if (scenario === "restartThenQuit") void supervisor.restart("one");
  else await supervisor.restart("one");
  if (scenario !== "restartThenQuit") await count();
  pressQuit();
  await session;
  await Bun.sleep(500);
  const outcome: SupervisorOutcome = {
    running,
    left: childrenAlive().length,
    exitCodes: supervisor.statuses.map(({ exitCode }) => exitCode),
  };
  for (const [, pid] of childrenAlive()) process.kill(Number(pid), "SIGKILL");
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
  process.exit(0);
};

if (command === "start") runApp();
else if (import.meta.main) await runSession(command as SupervisorScenario);
