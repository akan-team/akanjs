import { BrowserScript } from "./browserScript";
import { isSyncNavigationEnabled } from "./wsHub";

export const buildHmrClientScript = (syncNavigation: boolean) =>
  BrowserScript.build("hmrClientEntry.ts", { __AKAN_SYNC_NAVIGATION__: JSON.stringify(syncNavigation) });

export const HMR_CLIENT_SCRIPT = await buildHmrClientScript(isSyncNavigationEnabled());
