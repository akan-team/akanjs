import { AppHosts } from "akanjs/common";
import { WebArtifact } from "../web/webArtifact";

//? Declared at boot whatever the web setting: SSO and the origin checks consult these hosts on an api-only server too.
export class RouteHosts {
  static declare(
    artifactDir: string = WebArtifact.dir(),
    subRouteHostsEnv: string | undefined = process.env.AKAN_SUB_ROUTE_HOSTS,
  ): string[] {
    const routing = WebArtifact.routing(artifactDir, subRouteHostsEnv);
    if (!routing) return [];
    AppHosts.declare(routing.hosts);
    return routing.hosts;
  }

  static written(artifactDir: string = WebArtifact.dir()): boolean {
    return WebArtifact.written(artifactDir);
  }
}
