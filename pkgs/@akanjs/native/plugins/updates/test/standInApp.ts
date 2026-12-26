// An installed app without its window: the updates plugin on the folder it is started from, whose updates.json names
// its build. AKAN_TEST_KILL_AT ends it as kill -9 does right before the nth change it would make to the disk.
import { existsSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import type { DesktopServerStatus } from "../../../packages/desktop/src/plugin.ts";

const [app = "", action = ""] = process.argv.slice(2);
const killAt = Number(process.env.AKAN_TEST_KILL_AT ?? 0);
let changes = 0;
const step = () => {
  if (++changes === killAt) process.kill(process.pid, "SIGKILL");
};
const fs = process.getBuiltinModule("node:fs");
const { renameSync, rmSync, mkdirSync, openSync } = fs;
Object.assign(fs, {
  renameSync: (...args: Parameters<typeof renameSync>) => {
    step();
    return renameSync(...args);
  },
  rmSync: (...args: Parameters<typeof rmSync>) => {
    step();
    return rmSync(...args);
  },
  mkdirSync: (...args: Parameters<typeof mkdirSync>) => {
    step();
    return mkdirSync(...args);
  },
  openSync: (...args: Parameters<typeof openSync>) => {
    if (args[1] === "w") step();
    return openSync(...args);
  },
});
syncBuiltinESMExports();
const { createDesktopUpdates } = await import("../src/desktop.ts");
const { relaunchAfterExit } = await import("../../../packages/desktop/src/relaunch.ts");
const { readFileSync } = await import("node:fs");

const config = JSON.parse(readFileSync(join(app, "resources", "updates.json"), "utf8")) as { embeddedSequence: number };
const done = (what: string): never => {
  process.stdout.write(JSON.stringify({ build: config.embeddedSequence, what, changes }));
  process.exit(0);
};
const gaveUp: DesktopServerStatus = {
  state: "gaveUp",
  url: null,
  ready: Promise.resolve(false),
  startedAt: Promise.resolve(null),
  onState: () => () => {},
  session: "this start",
  resume: () => undefined,
  takeBack: () => Promise.resolve(false),
};
const root = dirname(dirname(app));
const dispatcher = createDispatcher(
  [
    createDesktopUpdates({
      platform: "linux",
      app,
      exeName: "demo",
      relaunch: (exe, moves) => relaunchAfterExit(exe, moves, { start: false }),
    }),
  ],
  {
    app: { id: "dev.test.updates", name: "Test", version: "1.0.0" },
    appDataDir: join(root, "roaming"),
    appLocalDataDir: join(root, "local"),
    server: existsSync(join(app, "resources", "server.json")) ? gaveUp : null,
    emit: () => {},
    registerFile: () => ({ url: "", mime: "", size: 0 }),
    onNativeEvent: () => () => {},
    quit: () => done("quit"),
  },
);
const launch = await dispatcher.launched;
if (launch.exit !== undefined) done("quit");
if (action === "wait") await Bun.sleep(1000);
if (action) {
  const answer = await dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin: "updates", method: action }), 1);
  if (!answer.ok) done(JSON.stringify(answer));
}
done("ran");
