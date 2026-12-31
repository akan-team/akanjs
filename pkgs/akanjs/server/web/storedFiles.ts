import { StoredFileUrl } from "akanjs/common";
import { carriedClientIps } from "../../signal/carriedClientIps";
import { copyBunRequestFields } from "../proxy";
import type { HttpRoutes } from "../routeTypes";

type FileRoute = (req: Request) => Response | Promise<Response | undefined> | undefined;

/** Reads a stored file through the route that serves it, so nobody is shown a file the route would refuse them. */
export class StoredFiles {
  readonly #route: FileRoute;

  private constructor(route: FileRoute) {
    this.#route = route;
  }

  /** `null` for an app without that route; `pathOf` gives a declared route its full path. */
  static of(routes: HttpRoutes, pathOf: (route: string) => string): StoredFiles | null {
    const served = Object.entries(routes ?? {}).find(([route]) => pathOf(route) === `${StoredFileUrl.prefix}/*`)?.[1];
    const route: unknown = served && typeof served === "object" && "GET" in served ? served.GET : served;
    return typeof route === "function" ? new StoredFiles(route as FileRoute) : null;
  }

  static holds(pathname: string) {
    return pathname.startsWith(`${StoredFileUrl.prefix}/`);
  }

  /**
   * The route's answer to a caller without a login, or `null` when it is not one to keep for everybody: refused, sent
   * elsewhere, or marked private.
   */
  async read(pathname: string, asked: Request): Promise<Response | null> {
    return await this.#read(pathname, asked, asked.signal);
  }

  /** `read` once more for a caller counted by the first, which goes on where that caller leaves. */
  async readAgain(pathname: string, asked: Request): Promise<Response | null> {
    return await this.#read(pathname, asked, null);
  }

  async #read(pathname: string, asked: Request, signal: AbortSignal | null) {
    const request = new Request(new URL(pathname, asked.url), { headers: { accept: "image/*" }, signal });
    copyBunRequestFields(request, asked);
    const carried = carriedClientIps.get(request);
    if (!signal && carried) carriedClientIps.set(request, { ...carried, isCounted: true });
    const answer = await this.#route(request);
    if (answer?.status === 404) return answer;
    return answer?.ok && !/\b(?:private|no-store)\b/i.test(answer.headers.get("cache-control") ?? "") ? answer : null;
  }
}
