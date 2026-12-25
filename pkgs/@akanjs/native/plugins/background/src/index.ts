import { definePlugin } from "../../../packages/core/src/index.ts";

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

export const background = definePlugin<BackgroundApi>("background", { methods: ["task", "done", "run"] });
