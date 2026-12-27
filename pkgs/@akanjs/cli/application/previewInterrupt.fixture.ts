import { appendFileSync } from "node:fs";
import path from "node:path";
import { type App, CommandContainer } from "@akanjs/devkit/command";
import { PreviewView } from "@akanjs/devkit/preview";
import { ApplicationScript } from "./application.script";
import { DevSupervisor } from "./devSupervisor";

const [, , command = "", ...flags] = process.argv;
const root = process.cwd();
const record = (role: string, pid: number) => appendFileSync(path.join(root, "pids"), `${role} ${pid}\n`);

//? The preview starts its own entry file as the dev server, so this file is both: a server that never gets ready, with
//? a process of its own below it that a signal to the server alone would leave behind.
if (command === "start") {
  DevSupervisor.childHooks();
  record("server", process.pid);
  const endsWithServer = 'process.once("disconnect", () => process.exit(0));';
  const endsByNothing = 'process.on("SIGINT", () => undefined); setInterval(() => undefined, 1_000);';
  const below = Bun.spawn([process.execPath, "-e", process.env.PREVIEW_BELOW_STAYS ? endsByNothing : endsWithServer], {
    ipc: () => undefined,
    stdio: ["ignore", "ignore", "ignore"],
  });
  record("below", below.pid);
  setInterval(() => undefined, 1_000);
} else {
  PreviewView.unavailableReason = () => undefined;
  const app = {
    name: "demo",
    cwdPath: root,
    workspace: { workspaceRoot: root },
    getDevPort: async () => Number(process.env.PREVIEW_PORT),
    getConfig: async () => ({ i18n: { defaultLocale: "en", locales: ["en"] }, api: { prefix: "/api" } }),
  } as unknown as App;
  await CommandContainer.get(ApplicationScript)
    .preview(app, { paths: ["/"], keep: flags.includes("--keep") })
    .catch((error: Error) => {
      process.stdout.write(`${error.message}\n`);
      process.exit(1);
    });
}
