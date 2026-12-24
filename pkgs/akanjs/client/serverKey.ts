import { AkanError, getEnv, getHomeServerOrigin } from "akanjs/base";
import { ServerOrigin } from "../base/serverOrigin";

export const serverOriginRefused = (message: string) =>
  new AkanError("serverOriginRefused", message, { statusCode: 400 });

//? `undefined` is the server the client calls now, `null` the home server.
export const switchedOf = (origin?: string | null): string | null => {
  if (origin === undefined) {
    getEnv();
    return ServerOrigin.active ?? null;
  }
  if (origin === null) return null;
  const parsed = ServerOrigin.parse(origin);
  if (!parsed) throw serverOriginRefused(`${origin} is no origin: an http(s) URL with no user, path, query or hash.`);
  return parsed === getHomeServerOrigin() ? null : parsed;
};

/**
 * `key` as one server's own: the server the client calls now, or `origin` (`null` for the home server). The home
 * server's is `key` itself, so a key written before the app switched servers still reads; any other is `<key>@<origin>`.
 */
export const serverKeyOf = (key: string, origin?: string | null) => ServerOrigin.keyOf(key, switchedOf(origin));
