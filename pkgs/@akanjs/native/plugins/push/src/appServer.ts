import { serverOriginMatches } from "../../../packages/core/src/serverOrigin.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { isLocalServer } from "./registration.ts";

type AppServers = Pick<DesktopContext, "dev" | "server" | "serverOrigins">;

const originOf = (url: string) => new URL(url.replace(/^ws/, "http")).origin;

/** Whether push may connect to `url`: a server the app is made for, the one it carries, a dev build's on this computer. */
export function isAppServer(url: string, { dev, server, serverOrigins }: AppServers): boolean {
  const origin = originOf(url);
  if (dev && isLocalServer(url)) return true;
  if (server?.url && originOf(server.url) === origin) return true;
  return serverOrigins.some((allowed) => allowed === origin || serverOriginMatches(origin, allowed));
}

/** Whether an address kept by an earlier run may stay: a carried server has another port by now, which a page names. */
export const mayStay = (url: string, ctx: AppServers) =>
  isAppServer(url, ctx) || (ctx.server !== null && isLocalServer(url));
