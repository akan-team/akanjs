import { AppHosts } from "akanjs/common";
import { ArtifactRouting } from "../web/artifactRouting";

//? Declared at boot whatever the web setting: SSO and the origin checks consult these hosts on an api-only server too.
export class RouteHosts {
  static declare(
    artifactDir: string = ArtifactRouting.dir(),
    subRouteHostsEnv: string | undefined = process.env.AKAN_SUB_ROUTE_HOSTS,
  ): string[] {
    const routing = ArtifactRouting.read(artifactDir, subRouteHostsEnv);
    if (!routing) return [];
    AppHosts.declare(routing.hosts);
    return routing.hosts;
  }

  static written(artifactDir: string = ArtifactRouting.dir()): boolean {
    return ArtifactRouting.written(artifactDir);
  }
}
