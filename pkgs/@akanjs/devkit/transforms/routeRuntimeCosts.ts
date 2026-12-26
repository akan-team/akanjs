import type { RouteRuntimeCause } from "./routeRuntimePlan";

//? A line of the app whose names the build could not read, and what the pages holding it load more for that.
export interface RouteRuntimeCost {
  file: string;
  line?: number;
  message: string;
  routes: string[];
  //? Brotli bytes, the mean over `routes`.
  bytes: number;
  //? Some of these pages lose their split by another line too, and keep the whole runtime until both are gone.
  shared: boolean;
}

export interface RouteRuntimeWarning {
  file: string;
  line: number;
  message: string;
  fix: string;
}

export interface RouteRuntimeCostsInput {
  causes: readonly RouteRuntimeCause[];
  //? The causes that stay once every name is written out.
  left: readonly RouteRuntimeCause[];
  routes: readonly string[];
  sizes: ReadonlyMap<string, number>;
  written: ReadonlyMap<string, number>;
}

const keyOf = ({ rule, file, line, message }: RouteRuntimeCause) => JSON.stringify([rule, file, line, message]);
const scoped = /^(?:apps|libs)\//;

export class RouteRuntimeCosts {
  //? Two builds of the same pages cut their chunks differently: under this a page lost nothing worth a line.
  static readonly least = 4 * 1024;

  static mayLose(causes: readonly RouteRuntimeCause[]): boolean {
    return causes.some(RouteRuntimeCosts.#isAuthors);
  }

  static readable(causes: readonly RouteRuntimeCause[], left: readonly RouteRuntimeCause[]): RouteRuntimeCause[] {
    const staying = new Set(left.map(keyOf));
    return causes.filter((cause) => RouteRuntimeCosts.#isAuthors(cause) && !staying.has(keyOf(cause)));
  }

  static of({ causes, left, routes, sizes, written }: RouteRuntimeCostsInput): RouteRuntimeCost[] {
    const readable = RouteRuntimeCosts.readable(causes, left);
    const lost = new Map(
      routes
        .map((route) => [route, (sizes.get(route) ?? 0) - (written.get(route) ?? 0)] as const)
        .filter(([, bytes]) => bytes >= RouteRuntimeCosts.least),
    );
    //? A page may lose its split by an entry it shares with a page holding the line: one line alone answers for both.
    const heldBy = readable.map((cause) =>
      readable.length === 1 ? [...lost.keys()] : cause.routes.filter((route) => lost.has(route)),
    );
    return readable
      .flatMap(({ file, line, message }, index) => {
        const held = heldBy[index] ?? [];
        if (!file || held.length === 0) return [];
        const total = held.reduce((sum, route) => sum + (lost.get(route) ?? 0), 0);
        const others = new Set(heldBy.filter((_, other) => other !== index).flat());
        return {
          file,
          ...(line ? { line } : {}),
          message,
          routes: held,
          bytes: Math.round(total / held.length),
          shared: held.some((route) => others.has(route)),
        };
      })
      .sort((a, b) => b.routes.length * b.bytes - a.routes.length * a.bytes);
  }

  static warnings({
    routes,
    costs = [],
    unread = [],
  }: {
    routes: number;
    costs?: readonly RouteRuntimeCost[];
    unread?: readonly RouteRuntimeWarning[];
  }): RouteRuntimeWarning[] {
    const measured = costs.map(({ file, line = 0, message, routes: held, bytes, shared }): RouteRuntimeWarning => ({
      file,
      line,
      message: `${held.length} of ${routes} pages load every module's code and texts for this line, ${Math.round(bytes / 1024)} KB more each: ${message}`,
      fix: shared
        ? "some of these pages wait for another line listed here too; `akan quality runtime` names every page"
        : "`akan quality runtime` names every page",
    }));
    return [...unread, ...measured];
  }

  static #isAuthors({ rule, file, routes }: RouteRuntimeCause) {
    return (rule === "reader" || rule === "store-side") && !!file && scoped.test(file) && routes.length > 0;
  }
}
