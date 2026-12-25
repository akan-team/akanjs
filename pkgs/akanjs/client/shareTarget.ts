import { shareTargetParams } from "../common/shareTargetParams";

/**
 * `.manifest({ shareTarget: shareTarget("/incoming") })` puts an installed web app into the system's share sheet for
 * text and links, in browsers that know the field (Chrome and Edge on Android, Windows and ChromeOS). The server
 * leaves what arrives in the browser, and `useIncoming()` lists it on the page named here.
 */
export const shareTarget = (page: string) => ({
  action: page,
  method: "GET" as const,
  params: { ...shareTargetParams },
});
