import { trimSlashes } from "akanjs/common";
import type { AkanRouteConfig } from "./types";

export interface AppRoutesSource {
  app: string;
  serveDomain: string;
}

export class AppRoutes {
  readonly domains = new Set<string>();
  readonly subRoutes = new Map<string, Set<string>>();
  readonly basePaths = new Set<string>();
  readonly branches = new Set<string>(["debug", "develop", "main"]);

  constructor(routes: AkanRouteConfig[], { app, serveDomain }: AppRoutesSource) {
    const routePageLibs = new Map<string, string[] | boolean>();
    for (const route of routes) {
      const basePath = route.basePath ? trimSlashes(route.basePath) : null;
      if (basePath !== null) this.basePaths.add(basePath);
      if (route.syncPageLibs !== undefined) {
        if (basePath === null)
          throw new Error(
            `A route in apps/${app}/akan.config.ts sets syncPageLibs without a basePath: only a basePath has lib pages of its own, so set the app's syncPageLibs.`,
          );
        const earlier = routePageLibs.get(basePath);
        if (earlier !== undefined && JSON.stringify(earlier) !== JSON.stringify(route.syncPageLibs))
          throw new Error(
            `Two routes in apps/${app}/akan.config.ts share basePath "${basePath}" and set different syncPageLibs: a basePath mounts one set of lib pages, so set it on one of them.`,
          );
        routePageLibs.set(basePath, route.syncPageLibs);
      }
      const domains = basePath !== null ? this.subRoutes.getOrInsert(basePath, new Set()) : this.domains;
      for (const branch of Object.keys(route.domains)) this.branches.add(branch);
      for (const domain of Object.values(route.domains).flat())
        if (domain) domains.add(domain.toLowerCase().replace(/:\d+$/, ""));
    }
    const appName = app.toLowerCase();
    const serveHost = serveDomain.toLowerCase();
    if (this.subRoutes.size === 0)
      this.branches.forEach((branch) => void this.domains.add(`${appName}-${branch}.${serveHost}`));
    else
      Array.from(this.subRoutes.entries()).forEach(([basePath, domains]) => {
        this.branches.forEach((domain) => void domains.add(`${basePath}-${domain}.${serveHost}`));
      });
  }
}
