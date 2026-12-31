import { AkanError } from "akanjs/base";
import type { PageDefinition, PathRoute, RoutePromptMeta } from "akanjs/client";
import { isGuardRefusal, Logger, parseSearchParams } from "akanjs/common";
import { AppScope, getRequestStore, RenderScope } from "akanjs/fetch";
import type { ReactNode } from "react";
import { RouteGuards } from "../../client/route/RouteGuards";
import { OutsideRefusal } from "../../common/outsideRefusal";
import type {
  PagePromptEntry,
  PagePromptRecord,
  PagePromptRefusal,
  PagePromptRun,
  PagePromptRunInput,
  PagePromptVisibleInput,
} from "../../signal/mcp/pagePrompt";
import { HandedReads } from "./HandedReads";

export interface PagePromptDrawInput {
  element: ReactNode;
  route: PathRoute;
  url: string;
  lang: string;
}

export type PagePromptDraw<T> = (input: PagePromptDrawInput) => Promise<T | null>;

interface RscPagePromptsProps {
  routes: () => PathRoute[];
  run: <T>(request: Request, routeId: string, fn: () => Promise<T>) => Promise<T>;
  defaultLocale: () => string;
}

// Runs the route's render functions without rendering: the returned JSX is never walked, so only the page's own
// `fetch.*` calls run, and they are read off the request scope's query log.
export class RscPagePrompts {
  static readonly logger = new Logger("RscPagePrompts");

  readonly #props: RscPagePromptsProps;
  #cache: { routes: PathRoute[]; entries: Promise<PagePromptEntry[]> } | null = null;

  constructor(props: RscPagePromptsProps) {
    this.#props = props;
  }

  /** Cached against the route array's identity: init and reload replace it, and nothing else changes a page. */
  list(): Promise<PagePromptEntry[]> {
    const routes = this.#props.routes();
    if (this.#cache?.routes === routes) return this.#cache.entries;
    const entries = this.#collect(routes);
    this.#cache = { routes, entries };
    return entries;
  }

  async run(input: PagePromptRunInput): Promise<PagePromptRun> {
    return (await this.#run(input, null)).run;
  }

  async draw<T>(input: PagePromptRunInput, draw: PagePromptDraw<T>): Promise<{ run: PagePromptRun; drawn: T | null }> {
    return await this.#run(input, draw);
  }

  async #run<T>(
    input: PagePromptRunInput,
    draw: PagePromptDraw<T> | null,
  ): Promise<{ run: PagePromptRun; drawn: T | null }> {
    const refused = (run: PagePromptRun) => ({ run, drawn: null });
    const entry = (await this.list()).find((candidate) => candidate.name === input.name);
    if (!entry) return refused({ ok: false, reason: "unknown", message: `Unknown prompt: ${input.name}.` });
    const route = this.#props.routes().find((candidate) => candidate.path === entry.pattern);
    const definition = await route?.renderPage.getRouteDefinition?.();
    if (!route || !definition)
      return refused({
        ok: false,
        reason: "error",
        message: `Prompt "${input.name}" lost its route between listing and run.`,
      });
    const params = Object.fromEntries(
      RscPagePrompts.#pathParams(entry.pattern).flatMap((name) =>
        input.arguments[name] === undefined ? [] : [[name, input.arguments[name]]],
      ),
    );
    const searchParams = Object.fromEntries(
      definition.args
        .filter((arg) => arg.kind === "search" && input.arguments[arg.name] !== undefined)
        .map((arg) => [arg.name, RscPagePrompts.#searchValue(arg.list, input.arguments[arg.name])]),
    );
    let resolved: Record<string, unknown>;
    try {
      resolved = definition.resolveArgs({ params, searchParams }, { strict: true });
    } catch (error) {
      return refused({
        ok: false,
        reason: "argument",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    const lang = input.language ?? this.#props.defaultLocale();
    const url = RscPagePrompts.urlOf(entry.pattern, { ...params, lang }, searchParams);
    const request = new Request(url, { headers: input.headers });
    return await this.#render(request, route.path, async () => {
      const props = {
        params: { ...params, lang },
        searchParams: parseSearchParams(new URL(url).search),
      };
      const renders = RscPagePrompts.#rendersOf(route);
      //? A guard's own reads decide who may see the screen and are no part of it, so the records start after them.
      let guardReads = 0;
      const returned: ReactNode[] = [];
      try {
        await RscPagePrompts.#scoped(entry, () => RouteGuards.run(renders, props));
        guardReads = getRequestStore()?.queryLog.length ?? 0;
        //? An app runs its load alone: no layout body and no `.render()`, so the snapshot holds only what it draws.
        if (entry.kind === "app")
          returned.push(await (definition as PageDefinition).loadApp(entry.name, { lang, ...resolved }));
        else for (const render of renders) returned.push(await render.render({ ...props, children: null }));
      } catch (error) {
        return refused(RscPagePrompts.#refusal(error));
      }
      const reads = (getRequestStore()?.queryLog ?? []).slice(guardReads);
      const records = await Promise.all(reads.map(RscPagePrompts.#settle));
      //? A load hands its reads over unawaited, so one that failed threw nowhere: a screen with nothing read is refused,
      //? unless it caught the failure itself, to draw what it says of one. What a layout hands on is no part of the page.
      if (records.length && records.every((record) => record.refusal)) {
        const failures = new Set(
          (await Promise.allSettled(reads.map(({ value }) => value))).map(RscPagePrompts.#reasonOf),
        );
        const failure = await new HandedReads(returned.at(-1)).findFailure(failures);
        if (failure) return refused({ ok: false, ...RscPagePrompts.#refusalOf(failure.error) });
      }
      const run: PagePromptRun = { ok: true, url, records, route: props };
      if (!draw || entry.kind !== "app" || !entry.static) return { run, drawn: null };
      return { run, drawn: await RscPagePrompts.#drawn(entry, () => draw({ element: returned[0], route, url, lang })) };
    });
  }

  //? The tool call stands whatever the drawing does: a failure only leaves the HTML out.
  static async #drawn<T>(entry: PagePromptEntry, draw: () => Promise<T | null>): Promise<T | null> {
    try {
      return await AppScope.run(entry.name, draw);
    } catch (error) {
      RscPagePrompts.logger.warn(
        `static app "${entry.name}" failed to draw: ${error instanceof Error ? (error.stack ?? error.message) : error}`,
      );
      return null;
    }
  }

  /** The names whose route guards let this caller see the screen, read with no arguments as a listing has none. */
  async visible({ names, headers, language }: PagePromptVisibleInput): Promise<string[]> {
    const lang = language ?? this.#props.defaultLocale();
    const routes = this.#props.routes();
    const entries = (await this.list()).filter((entry) => names.includes(entry.name));
    const verdicts = await Promise.all(
      entries.map(async (entry) => {
        const route = routes.find((candidate) => candidate.path === entry.pattern);
        if (!route) return false;
        const request = new Request(RscPagePrompts.urlOf(entry.pattern, { lang }, {}), { headers });
        return await this.#render(request, route.path, () =>
          RscPagePrompts.#scoped(entry, () =>
            RouteGuards.admits(RscPagePrompts.#rendersOf(route), { params: { lang }, searchParams: {} }),
          ),
        );
      }),
    );
    return entries.filter((_, idx) => verdicts[idx]).map((entry) => entry.name);
  }

  #render<T>(request: Request, routeId: string, fn: () => Promise<T>): Promise<T> {
    return this.#props.run(request, routeId, () => RenderScope.run(fn));
  }

  //? An app's tool is read-only, so its guards run under the load's query-only rule too; a prompt's run writes only
  //? where its page passes `duringRender`.
  static #scoped<T>(entry: PagePromptEntry, run: () => Promise<T>): Promise<T> {
    return entry.kind === "app" ? AppScope.run(entry.name, run) : run();
  }

  static #rendersOf(route: PathRoute) {
    return [...route.renderRootLayouts, ...route.renderLayouts, route.renderPage];
  }

  //? One namespace for prompts and apps: each `.prompt()` is also a text tool, and MCP keys a tool by its name alone.
  async #collect(routes: PathRoute[]): Promise<PagePromptEntry[]> {
    const entries: PagePromptEntry[] = [];
    const owners = new Map<string, { kind: PagePromptEntry["kind"]; path: string }>();
    const claim = (kind: PagePromptEntry["kind"], meta: RoutePromptMeta, path: string) => {
      const owner = owners.get(meta.name);
      if (owner)
        throw new AkanError(
          "routeConflict",
          `[route-convention] ${kind} "${meta.name}" is declared by both ${owner.path}${owner.kind === kind ? "" : ` (as its ${owner.kind})`} and ${path}`,
        );
      owners.set(meta.name, { kind, path });
      entries.push({ kind, ...meta, pattern: path });
    };
    for (const route of routes) {
      const definition = await route.renderPage.getRouteDefinition?.();
      if (definition?.kind !== "page") continue;
      const page = definition as PageDefinition;
      if (page.promptMeta) claim("prompt", page.promptMeta, route.path);
      for (const meta of page.appMetas) claim("app", meta, route.path);
    }
    // Alphabetical, like the tool catalogue: a client's slash menu and a prompt cache both key on order.
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  }

  static #pathParams(pattern: string) {
    return pattern
      .split("/")
      .filter((part) => part.startsWith(":"))
      .map((part) => part.slice(1))
      .filter((name) => name !== "lang");
  }

  // A prompt argument is one string, so a list arrives comma-separated; the URL repeats the key like a browser would.
  static #searchValue(list: boolean, raw: string): string | string[] {
    if (!list) return raw;
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  static urlOf(pattern: string, params: Record<string, string>, searchParams: Record<string, string | string[]>) {
    const pathname = pattern
      .split("/")
      .map((part) => (part.startsWith(":") ? encodeURIComponent(params[part.slice(1)] ?? "") : part))
      .join("/");
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(searchParams))
      for (const item of Array.isArray(value) ? value : [value]) search.append(name, item);
    const query = search.toString();
    return `http://127.0.0.1${pathname}${query ? `?${query}` : ""}`;
  }

  static #reasonOf(settled: PromiseSettledResult<unknown>): unknown {
    return settled.status === "rejected" ? settled.reason : undefined;
  }

  static async #settle(record: {
    key: string;
    args: Record<string, unknown>;
    returns: PagePromptRecord["returns"];
    value: Promise<unknown>;
  }): Promise<PagePromptRecord> {
    const { key, args, returns } = record;
    try {
      return { key, args, returns, value: await record.value };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { key, args, returns, error: message, refusal: RscPagePrompts.#refusalOf(error).reason };
    }
  }

  static #refusal(error: unknown): PagePromptRun {
    const refusal = RscPagePrompts.#refusalOf(error);
    if (refusal.reason === "error")
      RscPagePrompts.logger.warn(
        `page prompt body threw: ${error instanceof Error ? (error.stack ?? error.message) : error}`,
      );
    return { ok: false, ...refusal };
  }

  // By digest, not instanceof: the pages bundle carries its own copy of `AkanRedirectError`.
  static #refusalOf(error: unknown): { reason: PagePromptRefusal; message: string } {
    const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
    if (digest === "AKAN_REDIRECT") {
      const location = String((error as { location?: unknown }).location ?? "");
      return {
        reason: "redirect",
        message: `The page redirects to ${location}: the token's account may not view it, or a sign-in is required.`,
      };
    }
    if (digest === "AKAN_NOT_FOUND")
      return { reason: "not-found", message: "The page answers not-found for these arguments." };
    // A guard's refusal (or a miss) of an awaited `fetch.*` arrives as the remote `Err` with its `statusCode`. A 403
    // the server kept is the screen failing, not the caller's credential.
    if (isGuardRefusal(error))
      return {
        reason: "forbidden",
        message: `A query the screen makes refused the caller (${error.statusCode}).`,
      };
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    if (status === 404 && !OutsideRefusal.is(error))
      return { reason: "not-found", message: "A document the screen reads does not exist." };
    return { reason: "error", message: OutsideRefusal.messageOf(error) };
  }
}
