import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AppInfo } from "../../../packages/core/src/boot.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { resourcesOf, type Updater, type UpdatesConfig } from "./desktopState.ts";
import type { UpdatesApi, UpdatesEvents } from "./index.ts";

/** The package the app was installed from (boot.json `app.packagedAs`, platforms/linux-deb.ts and macos-pkg.ts). */
export const packageOf = (u: Updater): AppInfo["packagedAs"] => {
  if (u.windows || !u.installed) return undefined;
  const boot = JSON.parse(readFileSync(join(resourcesOf(u.installed, u.mac), "boot.json"), "utf8")) as {
    app?: AppInfo;
  };
  return boot.app?.packagedAs;
};

/**
 * An app the next package updates, whose folder is root's: no server is asked, and no download or trial that an earlier
 * install left in the user's folder is taken up.
 */
export const packagedUpdates = (
  config: UpdatesConfig,
  packagedAs: NonNullable<AppInfo["packagedAs"]>,
): DesktopPlugin<UpdatesApi, UpdatesEvents> => {
  const refuse = async (): Promise<never> => {
    throw new AkanNativeError(
      "UNSUPPORTED",
      `the app was installed from a .${packagedAs}: the next .${packagedAs} updates it`,
    );
  };
  return {
    id: "updates",
    events: { progress: () => () => {} },
    methods: {
      getState: async () => ({
        bundle: null,
        sequence: config.embeddedSequence,
        pending: null,
        trial: false,
        rolledBack: null,
        channel: config.channel,
        nativeApi: config.nativeApi,
      }),
      check: async () => ({ available: false, bundle: null, version: null, sequence: null, downloadSize: null }),
      download: refuse,
      apply: refuse,
      setChannel: refuse,
      notifyReady: async () => undefined,
      reset: async () => undefined,
    },
  };
};
