// Desktop: the background page is a window that is never shown.
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { setDesktopBackground } from "../../../packages/desktop/src/background.ts";
import { resolvePaths } from "../../../packages/desktop/src/ffi.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { keepsForAccount } from "../../account/src/desktopAccount.ts";
import { DesktopRunner } from "./desktopRunner.ts";
import type { BackgroundApi } from "./index.ts";

export function createDesktopBackground(appDir = resolvePaths().appDir) {
  let runner: DesktopRunner | null = null;
  const working = async (ctx: DesktopContext) => {
    if (!runner || !(await runner.isPage(ctx.window)))
      throw new AkanNativeError("UNSUPPORTED", "only the background page is given work");
    return runner;
  };
  return defineDesktopPlugin<BackgroundApi>({
    id: "background",
    setup(ctx) {
      const opened = new DesktopRunner(ctx, appDir);
      runner = opened;
      setDesktopBackground(opened);
      keepsForAccount(opened);
      ctx.onQuit(() => opened.close());
    },
    onDocumentEnd: ({ window }) => void runner?.documentEnded(window),
    methods: {
      task: async (_, ctx) => ({ task: (await working(ctx)).next() }),
      done: async ({ id, outcome }, ctx) => (await working(ctx)).finish(id, outcome),
      async run({ kind, name, data = {} }, ctx) {
        if (!ctx.dev) throw new AkanNativeError("UNSUPPORTED", "background.run() is for debug builds");
        if (!runner?.handles(kind))
          throw new AkanNativeError("NOT_FOUND", `this web bundle has no "${kind}" handler in its background.ts`);
        const schedules = Object.keys(runner.schedule);
        if (kind === "schedule" && !schedules.includes(name ?? ""))
          throw new AkanNativeError(
            "NOT_FOUND",
            `this web bundle has no schedule named "${name}" in its background.ts, which has: ${schedules.join(", ")}`,
          );
        const started = performance.now();
        const outcome = await runner.run({ kind, name, data });
        return { outcome, ms: performance.now() - started };
      },
    },
  });
}

export default createDesktopBackground();
