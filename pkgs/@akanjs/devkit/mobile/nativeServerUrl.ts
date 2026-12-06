import type { AkanNativeTarget, AkanRouteConfig, NativeEnv } from "akanjs";
import { trimSlashes } from "akanjs/common";
import type { PublicEnv } from "./nativePublicEnv";

export type NativeServerSource = "carried" | "public-env" | "local" | "target" | "routes" | "fallback";

export interface NativeServer {
  /** The origin the app calls, or null when a carried server hands the page its own at launch. */
  url: string | null;
  source: NativeServerSource;
}

interface NativeServerInput {
  env: NativeEnv;
  target: Pick<AkanNativeTarget, "name" | "basePath" | "serverUrl">;
  routes: AkanRouteConfig[];
  inlined: PublicEnv;
  appName: string;
  devPort: number;
  carried: boolean;
}

export class NativeServerUrl {
  static resolve({ env, target, routes, inlined, appName, devPort, carried }: NativeServerInput): NativeServer {
    if (carried) return { url: null, source: "carried" };
    const pinned = inlined.AKAN_PUBLIC_SERVER_URL;
    if (pinned) return { url: URL.canParse(pinned) ? new URL(pinned).origin : pinned, source: "public-env" };
    //? A local release has no dev gateway behind it, so its page calls the app's dev server on the port `akan start` gives.
    if (env === "local") return { url: `http://localhost:${devPort}`, source: "local" };
    const declared = target.serverUrl?.[env];
    if (declared) return { url: NativeServerUrl.#origin(target.name, env, declared), source: "target" };
    const domain = NativeServerUrl.routeDomain(routes, target.basePath, env);
    if (domain) return { url: `https://${domain}`, source: "routes" };
    return { url: `https://${appName}-${env}.${inlined.AKAN_PUBLIC_SERVE_DOMAIN}`, source: "fallback" };
  }

  //? baseEnv reads the runtime env's PUBLIC_AKAN_SERVER_URL before the inlined AKAN_PUBLIC_SERVER_URL.
  static runtimeEnv({ url, source }: NativeServer): Record<string, string> {
    return url && (source === "local" || source === "target" || source === "routes")
      ? { PUBLIC_AKAN_SERVER_URL: url }
      : {};
  }

  static allowedOrigins(target: Pick<AkanNativeTarget, "name" | "allowedServerOrigins">, env: NativeEnv): string[] {
    const list: unknown = env === "local" ? [] : (target.allowedServerOrigins?.[env] ?? []);
    if (!Array.isArray(list))
      throw new Error(`Native target '${target.name}': allowedServerOrigins.${env} must be a list of origins.`);
    return list.map((pattern: unknown) => {
      const text = String(pattern);
      const wildcard = text.startsWith("https://*.");
      const value = wildcard ? text.replace("*.", "") : text;
      const url = typeof pattern === "string" && URL.canParse(value) ? new URL(value) : null;
      if (url?.protocol !== "https:" || url.href !== `${url.origin}/` || url.hostname.includes("*"))
        throw new Error(
          `Native target '${target.name}': allowedServerOrigins.${env} names "${text}", which is not an https origin such as "https://example.com" or "https://*.example.com".`,
        );
      return wildcard ? `https://*.${url.host}` : url.origin;
    });
  }

  //? A wildcard domain is one the gateway answers, not a host a client can call.
  static routeDomain(routes: AkanRouteConfig[], basePath: string | undefined, env: NativeEnv) {
    const route = routes.find(
      (candidate) =>
        trimSlashes(candidate.basePath ?? "") === trimSlashes(basePath ?? "") && candidate.domains[env]?.length,
    );
    const domain = route?.domains[env]?.find((candidate) => !candidate.includes("*"));
    return domain?.toLowerCase();
  }

  static describe({ url, source }: NativeServer, env: NativeEnv) {
    if (source === "carried") return "the server the app carries, on a loopback port picked at launch";
    const from = {
      "public-env": "AKAN_PUBLIC_SERVER_URL",
      local: "the dev server of `akan start`",
      target: `serverUrl.${env}`,
      routes: `the first ${env} domain the routes give this target's basePath`,
      fallback: "<app>-<env>.<serveDomain>, as nothing names one",
    }[source];
    return `${url} (${from})`;
  }

  static async problemAgainst(shipped: string, bundle: string, appName: string) {
    const [was, now] = await Promise.all([
      NativeServerUrl.#recordedIn(shipped, appName),
      NativeServerUrl.#recordedIn(bundle, appName),
    ]);
    if (!was || !now || was === now) return null;
    return `it calls ${now}, the store build ${was} (name ${was} in the target's serverUrl or AKAN_PUBLIC_SERVER_URL)`;
  }

  //? A store build from before bundle.json kept serverUrl called its inlined pin, else the default host.
  static async #recordedIn(file: string, appName: string) {
    const source = Bun.file(file);
    if (!(await source.exists())) return null;
    const { web } = (await source.json()) as { web?: { serverUrl?: string; publicEnv?: PublicEnv } };
    if (web?.serverUrl) return web.serverUrl;
    const env = web?.publicEnv;
    if (!env) return null;
    if (env.AKAN_PUBLIC_SERVER_URL)
      return URL.canParse(env.AKAN_PUBLIC_SERVER_URL) ? new URL(env.AKAN_PUBLIC_SERVER_URL).origin : null;
    if (!env.AKAN_PUBLIC_ENV || !env.AKAN_PUBLIC_SERVE_DOMAIN) return null;
    return `https://${appName}-${env.AKAN_PUBLIC_ENV}.${env.AKAN_PUBLIC_SERVE_DOMAIN}`;
  }

  static #origin(target: string, env: NativeEnv, value: string) {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`)
      throw new Error(
        `Native target '${target}': serverUrl.${env} is "${value}", which is not an http(s) origin such as "https://api.example.com".`,
      );
    return url.origin;
  }
}
