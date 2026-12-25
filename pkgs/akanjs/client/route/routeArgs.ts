import { AkanError } from "akanjs/base";
import type { FieldToValue, ParamFieldType } from "akanjs/constant";

/** A scalar (`ID`, `String`, `Int`, `Float`, `Boolean`, `Date`) or an `enumOf` class — what a URL segment can carry. */
export type RouteArgType = ParamFieldType;
/** A search argument may also be a flat list, written `[String]`; the URL repeats the key or comma-separates it. */
export type RouteSearchType = RouteArgType | [RouteArgType];
export type RouteArgValue<T> = T extends [infer Item] ? FieldToValue<Item>[] : FieldToValue<T>;

export interface RouteArgOption {
  /** What the value is, read by the person filling the MCP prompt form in — so English. */
  desc?: string;
}

/** Every route sits under `/:lang`, so the locale segment reaches each stage as `lang` with no `.param()` for it. */
export interface RouteBaseArgs {
  lang: string;
}

/** A guard's second argument. `path` is a target to send the visitor back to, never a reason to let them in: CSR asks
 *  a guard again only when the route or an arg it declared moves, so a query it did not declare can move on. */
export interface RouteGuardRequest {
  /** The requested in-app path with its search, as `router.push` takes it; `undefined` while MCP lists the screen. */
  path?: string;
}

/** Interned like the definition marker: the declared args ride on the module's render function, read by the CSR
 *  render cache and by whoever watches the screen for a route drawn by width.
 * @internal
 */
export const routeArgsMarker = Symbol.for("akan.routeArgs");

export interface RouteArgInfo {
  /** A `breakpoint` is read off the screen, not the URL: `name` is the breakpoint and the value a boolean. */
  kind: "param" | "search" | "breakpoint";
  name: string;
  type: RouteArgType;
  list: boolean;
  desc?: string;
}

/** The args a route's `render` reads, or `undefined` with neither a chain nor `carryArgs` behind it. */
export const declaredArgsOf = (render: unknown) =>
  (render as { [routeArgsMarker]?: Pick<RouteArgInfo, "kind" | "name">[] } | null | undefined)?.[routeArgsMarker];

export interface RouteArgInput {
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
}

/** What the page prompt catalogue publishes for one declared argument. */
export interface RoutePromptArgument {
  name: string;
  description?: string;
  required: boolean;
}

export interface RoutePromptMeta {
  name: string;
  description: string;
  arguments: RoutePromptArgument[];
  static?: boolean;
}

export class RouteArgError extends AkanError<"routeArgInvalid"> {
  readonly arg: RouteArgInfo;
  constructor(arg: RouteArgInfo, message: string) {
    super("routeArgInvalid", message);
    this.arg = arg;
  }
}

/** A guard read an argument while MCP listed its screen, when none is known yet: the call decides with them. */
export class RouteArgPending extends AkanError<"routeArgPending"> {
  readonly digest = "AKAN_ROUTE_ARG_PENDING";
  constructor(name: string) {
    super("routeArgPending", `Argument "${name}" is not known while the screen is listed`);
    this.name = "RouteArgPending";
  }
}
