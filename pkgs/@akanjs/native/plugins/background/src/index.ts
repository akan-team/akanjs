import { invalidArgs } from "../../../packages/core/src/args.ts";
import { type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";

// The app's page without a window. The build puts `_akan/background.html` into the web bundle, with `_akan/background.json`
// beside it: `{ "handlers": ["push", …] }`, read by the shell before it makes a page nobody would answer in. The page asks
// for work until there is none. Plugins whose manifest says `windowless` work in it, the rest are UNSUPPORTED.

export interface BackgroundTask {
  id: string;
  /** What happened, by the name of its handler: "push", "transfer". */
  kind: string;
  name?: string;
  data: Record<string, unknown>;
  /** Milliseconds until the shell takes the page away. */
  limit: number;
}

/** "new": something changed. "none": there was nothing to do. "failed": the event is kept for the next page that listens. */
export type BackgroundOutcome = "new" | "none" | "failed";

export interface BackgroundApi {
  /** The background page only: the next piece of work. Without one the page is done, and gone right after. */
  task(): Promise<{ task?: BackgroundTask }>;
  /** The background page only. */
  done(args: { id: string; outcome: BackgroundOutcome }): Promise<void>;
  /** Debug builds only: hands an event to the background page as the system would. */
  run(args: {
    kind: string;
    name?: string;
    data?: Record<string, unknown>;
  }): Promise<{ outcome: BackgroundOutcome; ms: number }>;
}

const plugin = definePlugin<BackgroundApi>("background", { methods: ["task", "done", "run"] });

type RunArgs = Parameters<BackgroundApi["run"]>[0];
type Ran = ReturnType<BackgroundApi["run"]>;

export interface Background extends Omit<Plugin<BackgroundApi>, "run"> {
  /** Debug builds only: hands the background page an event as the system would. Of a `schedule` handler, its name. */
  run(kind: string, event?: string | object, call?: CallOptions): Ran;
  run(args: RunArgs, call?: CallOptions): Ran;
}

const isRunArgs = (args: unknown): args is RunArgs => {
  const { kind, name, data = {} } = (args ?? {}) as { [K in keyof RunArgs]?: unknown };
  if (kind === "schedule") return !!name && typeof name === "string";
  return !!kind && typeof kind === "string" && typeof data === "object";
};

export const background: Background = {
  ...plugin,
  run: async (asked: string | RunArgs, second?: string | object, third?: CallOptions) => {
    const event = asked === "schedule" ? { name: second } : { data: second };
    const [args, call] =
      typeof asked === "string" ? [{ kind: asked, ...event }, third] : [asked, second as CallOptions];
    if (!isRunArgs(args))
      throw invalidArgs(
        'background.run() takes the name of a schedule, or the event of another kind: background.run("schedule", "readAhead") or background.run("push", { data: { kind: "chat" } })',
      );
    return await plugin.run(args, call ?? {});
  },
};
