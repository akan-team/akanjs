import type { PathRoute } from "akanjs/client";
import { RouteGuards } from "../../client/route/RouteGuards";
import { RouteHead } from "../../client/route/RouteHead";
import { routeParts } from "../../common/routeConvention";

interface RscPublicRoutesProps {
  routes: () => PathRoute[];
  run: <T>(request: Request, fn: () => Promise<T>) => Promise<T>;
  defaultLocale: () => string;
}

/** The pages a sitemap may name: each opens for a visitor with no session, at one address, and lets itself be indexed. */
export class RscPublicRoutes {
  static readonly #atOnce = 8;
  static patienceMs = 5_000;
  readonly #props: RscPublicRoutesProps;

  constructor(props: RscPublicRoutesProps) {
    this.#props = props;
  }

  async list(): Promise<string[]> {
    const candidates = this.#props.routes().filter(({ path }) => {
      const [lang, ...rest] = routeParts(path);
      return lang === ":lang" && rest.every((part) => !part.startsWith(":"));
    });
    const listed: string[] = [];
    for (let at = 0; at < candidates.length; at += RscPublicRoutes.#atOnce) {
      const asked = candidates.slice(at, at + RscPublicRoutes.#atOnce);
      const verdicts = await Promise.all(asked.map((route) => this.#verdictOf(route)));
      listed.push(...asked.filter((_, idx) => verdicts[idx]).map(({ path }) => path));
    }
    return listed;
  }

  async #verdictOf(route: PathRoute): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), RscPublicRoutes.patienceMs);
    });
    try {
      return await Promise.race([this.#isPublic(route), late]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async #isPublic(route: PathRoute): Promise<boolean> {
    const lang = this.#props.defaultLocale();
    const props = { params: { lang }, searchParams: {} };
    const request = new Request(`http://127.0.0.1${route.path.replace(":lang", lang)}`);
    return await this.#props.run(request, async () => {
      await RouteGuards.run([...route.renderRootLayouts, ...route.renderLayouts, route.renderPage], props);
      return !RouteHead.isNoindex(await route.resolveHead?.(props));
    });
  }
}
