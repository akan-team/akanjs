import { shellBoot } from "../../base/shellBoot";
import { appBuildContract } from "../../common/appBuild";

//? An update replaces the page and not the shell, so a downloaded page names the build it was packed as.
export const shellAppBuild = (): string | null => {
  const { platform, app, env } = shellBoot() ?? {};
  const text = `${platform}-${env?.PUBLIC_AKAN_APP_BUILD ?? `${app?.version}+${app?.build}`}`;
  return appBuildContract.read(text) ? text : null;
};
