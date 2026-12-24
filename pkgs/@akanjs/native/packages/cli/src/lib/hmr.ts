// `akan-native dev <platform> --hmr`: state-preserving HMR (React Fast Refresh) through Bun's dev server.
//
//   .akan/native/dev/server.ts   child `bun` process: Bun.serve({ routes: { "/": <web.devEntry> },
//                         development: { hmr: true } }) on 127.0.0.1:<A>. Bun bundles the source,
//                         embeds its own react-refresh runtime and pushes updates over /_bun/hmr.
//   gateway (this file)   127.0.0.1:<B>, the only port a host talks to:
//                           /_bun/hmr   WebSocket, proxied to A
//                           /_bun/*     HTTP, proxied to A (client bundle, assets, error reports)
//                           /__akan_native/*   web: init.js; native hosts answer these themselves
//                           public file <entry dir>/public, then web.dir
//                           else        the page: A's HTML + init.js tag + WebSocket shim + CSP
//   hosts                 dev builds with shell.json `devServer` fetch every path outside
//                         /__akan_native/* from B and keep their origin (app://localhost,
//                         https://app.localhost), so the bridge, ACL, storage and CSP behave as
//                         in a normal build. The web platform opens B directly.
//
// Bun's client opens `new URL("/_bun/hmr", location.origin)`: app:// is no WebSocket scheme and
// Android's wss://app.localhost is not served, so on native hosts a shim in the page points that
// socket at ws://localhost:<B> (verified reachable: WKWebView from app://, Android WebView from
// https://app.localhost through `adb reverse`; ws://10.0.2.2 is blocked there as insecure).
//
// External dev server (akanjs readiness O4-1, `upstream`): instead of Bun's dev server the gateway
// proxies another one (the akan dev server). Every path outside /__akan_native/* goes there, HTML answers
// get init.js, the shim and the policy, and the HMR socket path is the app's (`hmrPath`, e.g.
// /_akan/hmr). Only that path is redirected: other same-origin sockets fail as in a release build.
// Real iPhones (O4-3) reach the gateway on the Mac's LAN address (`publicHost`).

import { existsSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Platform } from "../../../core/src/index.ts";
import { buildCsp, type CspConfig, hasCspMeta, injectCspMeta, parseCsp, serializeCsp } from "./csp.ts";
import { decodedText, DevUpstream, type RelayedSocket } from "./hmr-upstream.ts";
import { injectInitScript } from "./html.ts";
import { CliError } from "./log.ts";
import type { Project } from "./project.ts";
import { isHostPath, routeRequest } from "./routes.ts";

export const HMR_PATH = "/_bun/hmr";

// ------------------------------------------------------------------ pure parts (unit tested)

/** The app's source HTML for Bun's dev server: web.devEntry, else index.html in the app folder. */
export function resolveDevEntry(project: Project): string {
  const configured = project.config.web.devEntry;
  const path = resolve(project.appDir, configured ?? "index.html");
  if (existsSync(path) && statSync(path).isFile()) return path;
  if (configured) throw new CliError(`web.devEntry: ${path} not found`);
  throw new CliError(
    `--hmr needs the app's source HTML (the page whose <script type="module" src> starts the app), but ${path} does not exist. ` +
      `Set web.devEntry in akan-native.config.ts, e.g. web: { devEntry: "src/index.html" }.`,
  );
}

//? The shim sits inline in a <script>: a "</script>" or "<!--" in a value would end or change that element.
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * Inline classic script in the dev page. It runs while the document is parsed, so before Bun's
 * client (a module script, deferred).
 * - Bun's error overlay host gets its style with setAttribute("style"), which a hash-based policy
 *   refuses (style-src-attr); the same text through CSSOM (style.cssText) is allowed. Only that
 *   element: the app's own style attributes meet the policy as in a build.
 * - `socket` (native hosts): WebSockets the page opens on its own origin to the HMR path (or one of
 *   `paths`, the app's own sockets relayed by the gateway) go to the gateway's origin instead, and
 *   `window.__AKAN_NATIVE_DEV__.gateway` tells the app its page came through the gateway.
 * - `socket.relayBodies` (Android): fetch and XMLHttpRequest calls on the page's origin with a method
 *   other than GET or HEAD go to the gateway's http origin instead. shouldInterceptRequest hands the
 *   shell no request body, so the host cannot carry them; http://localhost is a trustworthy origin
 *   there, so the call is not mixed content, and the dev server answers the app origin's CORS.
 */
export function devShim(socket?: { origin: string; path?: string; paths?: string[]; relayBodies?: boolean }): string {
  const overlay =
    "var A=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){" +
    'if(n==="style"&&this.localName==="bun-hmr"){this.style.cssText=v;return}return A.call(this,n,v)};';
  const redirect =
    socket === undefined
      ? ""
      : "var W=window.WebSocket,T=" +
        scriptJson(socket.origin) +
        ",P=" +
        scriptJson([socket.path ?? HMR_PATH, ...(socket.paths ?? [])]) +
        ";function S(u,p){try{var x=new URL(String(u),location.href);if(P.indexOf(x.pathname)>=0&&x.host===location.host)u=T+x.pathname+x.search}catch(e){}return p===undefined?new W(u):new W(u,p)}" +
        "S.prototype=W.prototype;S.CONNECTING=0;S.OPEN=1;S.CLOSING=2;S.CLOSED=3;window.WebSocket=S;";
  const gateway = socket?.origin.replace(/^ws/, "http");
  const marker = gateway === undefined ? "" : `window.__AKAN_NATIVE_DEV__={gateway:${scriptJson(gateway)}};`;
  const bodies = !socket?.relayBodies
    ? ""
    : "var G=" +
      scriptJson(gateway) +
      ';function R(u,m){try{var x=new URL(String(u),location.href);m=String(m||"GET").toUpperCase();' +
      'if(x.origin===location.origin&&m!=="GET"&&m!=="HEAD"&&x.pathname.indexOf("/__akan_native/")!==0)return G+x.pathname+x.search}catch(e){}return null}' +
      "var F=window.fetch;if(F)window.fetch=function(i,o){var q=window.Request&&i instanceof window.Request," +
      'r=R(q?i.url:i,(o&&o.method)||(q?i.method:"GET"));return r?F.call(this,q?new window.Request(r,i):r,o):F.apply(this,arguments)};' +
      "var X=window.XMLHttpRequest&&window.XMLHttpRequest.prototype,N=X&&X.open;" +
      "if(N)X.open=function(m,u){var r=R(u,m);if(r)arguments[1]=r;return N.apply(this,arguments)};";
  return `(function(){${overlay}${redirect}${marker}${bodies}})();`;
}

/**
 * What Bun's dev client needs on top of the app's policy: its updates run as blob: scripts, and
 * its socket goes to ws://localhost:<port> (neither is covered by 'self' from app://). A directive
 * that is absent and has no default-src is unrestricted and stays absent.
 */
export function devCspSources(policy: string, wsOrigin: string): string {
  const map = parseCsp(policy);
  const add = (directive: string, sources: string[]) => {
    let list = map.get(directive);
    if (!list) {
      const fallback = map.get("default-src");
      if (!fallback) return;
      list = [...fallback];
      map.set(directive, list);
    }
    if (list.includes("'none'")) list.splice(list.indexOf("'none'"), 1);
    for (const source of sources) if (!list.includes(source)) list.push(source);
  };
  add("script-src", ["blob:"]);
  if (map.has("script-src-elem")) add("script-src-elem", ["blob:"]);
  const local = /^ws:\/\/localhost:(\d+)$/.exec(wsOrigin);
  const origins = local ? [wsOrigin, `ws://127.0.0.1:${local[1]}`] : [wsOrigin];
  //? The same origins over http: Android sends the page's calls that carry a body there (devShim relayBodies).
  add("connect-src", [...origins, ...origins.map((origin) => origin.replace(/^ws/, "http"))]);
  return serializeCsp(map);
}

export interface DevHtmlOptions {
  platform: Platform;
  /** The gateway's port. */
  port: number;
  /** Where the page's HMR socket goes (native hosts). Default ws://localhost:<port>. */
  wsOrigin?: string;
  /** The HMR socket path the page opens. Default Bun's /_bun/hmr. */
  hmrPath?: string;
  /** The app's own socket paths the gateway relays too (W4). */
  wsPaths?: string[];
  /** security.csp; the policy is built from the rewritten page, as `akan-native build` does (SEC-4). */
  csp?: CspConfig;
}

/**
 * Bun's page → the page a host serves: the init.js tag first in <head> (IN-3), the dev shim right
 * before Bun's client script, then the CSP <meta> with the hashes of the final inline scripts
 * (Bun's own and the shim included) plus devCspSources.
 */
export function rewriteDevHtml(html: string, opts: DevHtmlOptions): { html: string; warnings: string[] } {
  const warnings: string[] = [];
  let out = injectInitScript(html, "/");
  // The web page is on the gateway itself: Bun's client finds its socket without help.
  const socket =
    opts.platform === "web"
      ? undefined
      : {
          origin: opts.wsOrigin ?? `ws://localhost:${opts.port}`,
          path: opts.hmrPath ?? HMR_PATH,
          paths: opts.wsPaths ?? [],
          relayBodies: opts.platform === "android",
        };
  const tag = `<script>${devShim(socket)}</script>`;
  // Before Bun's client, else before the page's first script after init.js (an app's module script
  // may open its socket at once), else at the end of <head>.
  const client = /<script\b[^>]*\bdata-bun-dev-server-script\b/i.exec(out);
  const initEnd = out.indexOf('__akan_native/init.js"></script>');
  const afterInit = initEnd >= 0 ? initEnd + '__akan_native/init.js"></script>'.length : 0;
  const nextScript = /<script\b/i.exec(out.slice(afterInit));
  const headEnd = /<\/head\s*>/i.exec(out);
  const at = client
    ? client.index
    : nextScript
      ? afterInit + nextScript.index
      : headEnd
        ? headEnd.index
        : out.indexOf("</script>") + "</script>".length;
  out = out.slice(0, at) + tag + out.slice(at);
  if (opts.csp !== undefined) {
    const built = buildCsp(opts.csp, out);
    warnings.push(...built.warnings);
    out = injectCspMeta(out, devCspSources(built.policy, socket?.origin ?? `ws://localhost:${opts.port}`));
  } else if (hasCspMeta(out)) {
    warnings.push(
      `the dev entry has its own Content-Security-Policy <meta>; HMR needs script-src blob: and connect-src ${socket?.origin ?? `ws://localhost:${opts.port}`} (or use security.csp, which akan-native extends in dev)`,
    );
  }
  return { html: out, warnings };
}

export type DevRoute =
  | { kind: "hmr" }
  | { kind: "bun" }
  | { kind: "init" }
  | { kind: "page" }
  /** Absolute path of a public file. */
  | { kind: "file"; path: string }
  | { kind: "not-found" };

/**
 * The gateway's decision for a path, on top of the host routing rules (lib/routes.ts): Bun's own
 * paths go to Bun, index.html and SPA routes are the rewritten page, public files come from
 * `publicDirs` (first match wins; index.html is always the page).
 */
export function routeDevRequest(pathname: string, publicDirs: string[], hmrPath = HMR_PATH): DevRoute {
  if (pathname === hmrPath) return { kind: "hmr" };
  if (pathname.startsWith("/_bun/")) return { kind: "bun" };
  const find = (rel: string) =>
    publicDirs.map((dir) => join(dir, rel)).find((path) => existsSync(path) && statSync(path).isFile());
  const route = routeRequest(pathname, (rel) => find(rel) !== undefined);
  switch (route.kind) {
    case "init":
      return { kind: "init" };
    case "asset":
      if (route.path === "index.html") return { kind: "page" };
      return { kind: "file", path: find(route.path)! };
    default:
      // /__akan_native/ipc and /__akan_native/file/* belong to the native hosts, which never forward them.
      return { kind: "not-found" };
  }
}

// ------------------------------------------------------------------ gateway

export interface HmrContext {
  project: Project;
  /** web: the /__akan_native/init.js text. Native hosts serve their own. */
  initScript?: () => string;
}

export interface HmrOptions {
  platform: Platform;
  /** The app's source HTML for Bun's dev server; unused with `upstream`. */
  entry?: string;
  /** An external dev server's origin (akanjs readiness O4-1), proxied instead of Bun's dev server. */
  upstream?: string;
  /** The HMR socket path the page opens (O4-2). Default Bun's /_bun/hmr. */
  hmrPath?: string;
  /**
   * The app's own WebSocket paths (W4), e.g. ["/ws"]: a socket the page opens on its origin to one of
   * them goes through the gateway to the dev server (`upstream`), so a real iPhone reaches the Mac's
   * server as it does the pages.
   */
  wsPaths?: string[];
  /** The host the app reaches the gateway at: a LAN address for a real iPhone (O4-3). Default the loopback name. */
  publicHost?: string;
  /** 0 = any free port. */
  port: number;
  hostname: string;
  /** Read on every request: akan-native dev replaces the project and init.js after a config change. */
  context: HmrContext;
  /** Bun's dev server output. */
  onLine: (line: string) => void;
  /** Gateway problems (each text once). */
  onWarning: (text: string) => void;
}

export interface HmrServer {
  /** The gateway, e.g. http://127.0.0.1:52011 */
  url: string;
  port: number;
  /** Rejects when Bun's dev server ends on its own. */
  exited: Promise<number>;
  stop(): void;
}

const noCache = { "cache-control": "no-cache" };
const plainText = { "content-type": "text/plain; charset=utf-8" };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

class HmrGateway {
  readonly #opts: HmrOptions;
  readonly #upstream: DevUpstream;
  readonly #hmrPath: string;
  readonly #relayed: Set<string>;
  readonly #warned = new Set<string>();

  constructor(opts: HmrOptions, upstream: DevUpstream) {
    this.#opts = opts;
    this.#upstream = upstream;
    this.#hmrPath = opts.hmrPath ?? HMR_PATH;
    this.#relayed = new Set([this.#hmrPath, ...(opts.wsPaths ?? [])]);
  }

  serve() {
    return Bun.serve<RelayedSocket>({
      hostname: this.#opts.hostname,
      port: this.#opts.port,
      // A dev server builds a page on its first request (27 s on a Windows VM): Bun's default 10 s idle timeout closed
      // the shell's request first, and the shell fell back to its bundled files, which a dev build has none of.
      idleTimeout: 0,
      fetch: (req, srv) => this.#answer(req, srv),
      websocket: this.#upstream.relay(),
    });
  }

  async #answer(req: Request, srv: Bun.Server<RelayedSocket>): Promise<Response | undefined> {
    const url = new URL(req.url);
    const port = srv.port ?? this.#opts.port;
    if (this.#relayed.has(url.pathname) && req.headers.get("upgrade")?.toLowerCase() === "websocket")
      return this.#upgrade(req, srv, url);
    // Everything but the HMR socket goes to the dev server (an app socket's HTTP fallback too).
    if (this.#opts.upstream && url.pathname !== this.#hmrPath) return this.#fromExternal(req, url, port);
    const route = routeDevRequest(url.pathname, this.#publicDirs(), this.#hmrPath);
    try {
      switch (route.kind) {
        case "hmr":
          return this.#upgrade(req, srv, url);
        case "bun":
          return await this.#upstream.proxy(req, url.pathname + url.search);
        case "init":
          return this.#init();
        case "page":
          if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
          return await this.#page(port);
        case "file":
          return new Response(Bun.file(route.path), { headers: noCache });
        case "not-found":
          return HmrGateway.#notFound();
      }
    } catch (error) {
      return this.#failed(`dev gateway: ${url.pathname}: ${messageOf(error)}`, 502);
    }
  }

  #upgrade(req: Request, srv: Bun.Server<RelayedSocket>, url: URL): Response | undefined {
    if (srv.upgrade(req, { data: { queue: [], path: url.pathname + url.search } })) return undefined;
    return new Response("expected a WebSocket upgrade", { status: 400 });
  }

  /** /__akan_native/* is the host's (web: init.js here); everything else is the external dev server's. */
  async #fromExternal(req: Request, url: URL, port: number): Promise<Response> {
    try {
      if (isHostPath(url.pathname))
        return url.pathname === "/__akan_native/init.js" ? this.#init() : HmrGateway.#notFound();
      const res = await this.#upstream.proxy(req, url.pathname + url.search);
      if (req.method !== "GET" || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
      if (res.status !== 200) return res;
      const html = decodedText(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-encoding"));
      return this.#rewritten(html, port);
    } catch (error) {
      const running = `(is the dev server at ${this.#upstream.origin} running?)`;
      return this.#failed(`dev gateway: ${url.pathname}: ${messageOf(error)} ${running}`, 502);
    }
  }

  async #page(port: number): Promise<Response> {
    const url = `${this.#upstream.origin}/`;
    const res = await fetch(url, { headers: { accept: "text/html" } });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html"))
      return this.#upstream.proxy(new Request(url), "/");
    return this.#rewritten(await res.text(), port);
  }

  #rewritten(html: string, port: number): Response {
    const { platform, wsPaths, publicHost, context } = this.#opts;
    try {
      const { html: page, warnings } = rewriteDevHtml(html, {
        platform,
        port,
        // ws://localhost unless the app is on another device (verified from app:// and, through adb
        // reverse, from https://app.localhost).
        wsOrigin: `ws://${publicHost ?? "localhost"}:${port}`,
        hmrPath: this.#hmrPath,
        wsPaths,
        csp: context.project.config.security?.csp,
      });
      for (const warning of warnings) this.#warnOnce(warning);
      return new Response(page, { headers: { ...noCache, "content-type": "text/html; charset=utf-8" } });
    } catch (error) {
      return this.#failed(`dev gateway: the page: ${messageOf(error)}`, 500);
    }
  }

  #init(): Response {
    const init = this.#opts.context.initScript?.();
    if (init === undefined) return HmrGateway.#notFound();
    return new Response(init, { headers: { ...noCache, "content-type": "text/javascript; charset=utf-8" } });
  }

  #publicDirs(): string[] {
    const { entry, context } = this.#opts;
    const { appDir, config } = context.project;
    return [...(entry ? [join(dirname(entry), "public")] : []), resolve(appDir, config.web.dir)];
  }

  #failed(message: string, status: number): Response {
    this.#warnOnce(message);
    return new Response(message, { status, headers: plainText });
  }

  #warnOnce(text: string): void {
    if (this.#warned.has(text)) return;
    this.#warned.add(text);
    this.#opts.onWarning(text);
  }

  static #notFound(): Response {
    return new Response("not found", { status: 404, headers: plainText });
  }
}

const startUpstream = async (opts: HmrOptions): Promise<DevUpstream> => {
  if (opts.upstream) return DevUpstream.external(opts.upstream);
  if (!opts.entry) throw new CliError("the dev gateway needs web.devEntry or an upstream dev server");
  return await DevUpstream.bun(opts.context.project, opts.entry, opts.onLine);
};

export async function startHmrServer(opts: HmrOptions): Promise<HmrServer> {
  const upstream = await startUpstream(opts);
  let server: ReturnType<HmrGateway["serve"]>;
  try {
    server = new HmrGateway(opts, upstream).serve();
  } catch (error) {
    upstream.stop();
    throw new CliError(
      `dev gateway on ${opts.hostname}:${opts.port}: ${messageOf(error)} (choose another with --port)`,
    );
  }
  const publicHost = opts.publicHost ?? (opts.hostname === "localhost" ? "localhost" : "127.0.0.1");
  const port = server.port ?? opts.port;
  return {
    url: `http://${publicHost}:${port}`,
    port,
    exited: upstream.exited,
    stop() {
      server.stop(true);
      upstream.stop();
    },
  };
}

/** The Mac's private IPv4 address on a network (Wi-Fi or Ethernet), for a real iPhone (O4-3). */
export function lanAddress(interfaces = networkInterfaces()): string | undefined {
  const privateLan = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  for (const [name, list] of Object.entries(interfaces)) {
    if (/^(lo|utun|bridge|awdl|llw|vmnet|docker)/.test(name)) continue;
    const v4 = list?.find((a) => a.family === "IPv4" && !a.internal && privateLan(a.address));
    if (v4) return v4.address;
  }
  return undefined;
}
