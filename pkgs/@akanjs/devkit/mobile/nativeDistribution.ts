import type { App } from "../command";
import type { DesktopServerBundle } from "./desktopServerStage";
import type { NativePlatform } from "./mobileTarget";
import type { NativeBuildApiModule } from "./nativeApi";
import { ServerBundleSecrets } from "./serverBundleSecrets";

interface DistributionOptions {
  platform: NativePlatform;
  /** Default "release". */
  profile?: "debug" | "release";
  request: Parameters<NativeBuildApiModule["requestedDistribution"]>[2];
  server: DesktopServerBundle | undefined;
}

export class NativeDistribution {
  //* Only what the command asked for is signed or uploaded. A release's server is searched for the workspace's secret
  //* values first, signed or not: an unsigned app is handed out too, and an update is published to every install. The
  //* one line naming the identity and the service comes right before the build.
  static async of(
    app: App,
    api: NativeBuildApiModule,
    { platform, profile = "release", request, server }: DistributionOptions,
  ) {
    const distribution = api.requestedDistribution(platform, profile, request);
    if (server && profile === "release") await NativeDistribution.#assertServerClean(app, server);
    if (!distribution.notice) {
      if (distribution.unused.length && (platform === "macos" || platform === "windows"))
        app.logger.info(`${distribution.unused.join(", ")} set: this build is not signed without --sign.`);
      return distribution;
    }
    app.logger.warn(distribution.notice);
    return distribution;
  }

  static async #assertServerClean(app: App, server: DesktopServerBundle) {
    const unread = await new ServerBundleSecrets(app.workspace.workspaceRoot, app.cwdPath).assertClean(server.dir);
    if (unread.length)
      throw new Error(
        `The server this app carries was not searched for the secret values of ${unread.join(", ")}, which could not be evaluated with no app env set, so the release stops here.`,
      );
  }
}
