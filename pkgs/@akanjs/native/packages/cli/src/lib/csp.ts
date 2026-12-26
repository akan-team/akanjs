// Content-Security-Policy for index.html (SEC-4).
//
// The SPA's CSS, and its JS unless a bundler left it in files of the web folder, are inlined into
// index.html (IN-1), so a policy without 'unsafe-inline' has to allow them by hash. The build hashes every inline <script> and <style>
// of the final index.html and adds the hashes to script-src / style-src, like Tauri does for its
// assets (tauri-codegen/src/embedded_assets.rs CspHashes, tauri/src/manager/mod.rs set_csp).
//
// Delivery: a <meta http-equiv> as the first element of <head>. It works the same on the four
// platforms and on any static web host, without native changes. What a meta policy cannot do
// (frame-ancestors, report-to, sandbox) does not apply to an app page that is always the top
// document of its WebView; web deployments that need frame-ancestors set it as a server header.

import { createHash } from "node:crypto";
import { EXTERNAL_SCHEMES, NEVER_EXTERNAL_SCHEMES } from "../../../core/src/contract.ts";
import { schemeOf } from "../../../core/src/kernel.ts";
import { CliError } from "./log.ts";

export type CspDirectives = Record<string, string | string[]>;
/** "strict" is akan-native's recommended policy; a string or a directive map is used as given. */
export type CspConfig = "strict" | string | CspDirectives;

/**
 * Everything an akan-native app needs and nothing else: the page, init.js, the bridge (desktop fetch to
 * /__akan_native/ipc, Android /__akan_native/hello + MessagePort; iOS messageHandlers are outside CSP), FileRefs
 * (/__akan_native/file/*), blob:/data: images and media (camera, file-picker, filesystem on the web), dev
 * live reload (same-origin EventSource), fetch() of blob:/data: URLs (web FileRefs). Remote APIs,
 * CDNs and fonts must be added by the app.
 */
export const STRICT_CSP: Record<string, string[]> = {
  "default-src": ["'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
  "img-src": ["'self'", "blob:", "data:"],
  "media-src": ["'self'", "blob:", "data:"],
  "font-src": ["'self'", "data:"],
  // blob:/data: too: on the web a FileRef is a blob: URL, and apps read it with fetch(ref.url).
  "connect-src": ["'self'", "blob:", "data:"],
  "worker-src": ["'self'", "blob:"],
  "frame-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'none'"],
  "form-action": ["'self'"],
};

/**
 * What an akanjs app adds to STRICT_CSP: remote styles, images, media, fonts, frames and APIs over TLS, inline styles
 * and WebAssembly. Only scripts stay strict ('self', inline ones by hash): injected script must not reach the native
 * bridge.
 */
const APP_CSP_OVERLAY: Record<string, string[]> = {
  "script-src": ["'wasm-unsafe-eval'"],
  "style-src": ["'unsafe-inline'", "https:"],
  "img-src": ["https:"],
  "media-src": ["https:"],
  "font-src": ["https:"],
  "connect-src": ["https:", "wss:"],
  "frame-src": ["https:"],
  "base-uri": ["'self'"],
};

const FETCH_DIRECTIVES = [
  "child-src",
  "connect-src",
  "fenced-frame-src",
  "font-src",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "object-src",
  "prefetch-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "worker-src",
];

const withSources = (policy: Record<string, string[]>, directive: string, sources: readonly string[]) => {
  const list = policy[directive] ?? [];
  policy[directive] = [...new Set([...list.filter((source) => source !== "'none'"), ...sources])];
};

const overlaid = (base: Readonly<Record<string, readonly string[]>>, overlay: Record<string, readonly string[]>) => {
  const policy = Object.fromEntries(Object.entries(base).map(([directive, sources]) => [directive, [...sources]]));
  for (const [directive, sources] of Object.entries(overlay)) withSources(policy, directive, sources);
  return policy;
};

/** @internal */
export const APP_CSP: Readonly<Record<string, readonly string[]>> = overlaid(STRICT_CSP, APP_CSP_OVERLAY);

/** @internal */
export function appCsp(asked: CspDirectives = {}, plainOrigins: readonly string[] = []): Record<string, string[]> {
  const policy = overlaid(APP_CSP, {
    "connect-src": [...plainOrigins, ...plainOrigins.map((origin) => origin.replace(/^http/, "ws"))],
    "img-src": plainOrigins,
    "media-src": plainOrigins,
  });
  const named = new Map<string, string[]>();
  for (const [key, sources] of Object.entries(asked)) {
    const directive = key.toLowerCase();
    const list = typeof sources === "string" ? sources.split(/\s+/).filter(Boolean) : sources;
    named.set(directive, [...(named.get(directive) ?? []), ...list]);
  }
  // Each fetch directive the default names overrides default-src, so a default-src entry has to reach every one.
  const everywhere = named.get("default-src") ?? [];
  named.delete("default-src");
  if (everywhere.length)
    for (const directive of Object.keys(policy))
      if (directive === "default-src" || (directive !== "object-src" && FETCH_DIRECTIVES.includes(directive)))
        withSources(policy, directive, everywhere);
  const variant = /^(script|style)-src-(elem|attr)$/;
  // A directive the default lacks starts from its CSP fallback, else naming it would drop 'self' and the hashes.
  for (const [directive, sources] of [...named].sort(([a], [b]) => Number(variant.test(a)) - Number(variant.test(b)))) {
    const from = variant.test(directive)
      ? directive.replace(/-(elem|attr)$/, "")
      : FETCH_DIRECTIVES.includes(directive)
        ? "default-src"
        : null;
    policy[directive] ??= [...(from ? (policy[from] ?? []) : [])];
    withSources(policy, directive, sources);
  }
  return policy;
}

/** @internal The http(s) servers a page under this policy may fetch from, as the URL patterns of a plugin's scope. */
export function connectUrls(config: CspConfig | undefined): string[] {
  if (config === undefined) return ["https://*:*", "http://*:*"];
  const policy = toMap(config);
  const sources = policy.get("connect-src") ?? policy.get("default-src") ?? ["*"];
  return [
    ...new Set(
      sources.flatMap((given) => {
        const source = given.toLowerCase();
        if (source === "*") return ["https://*:*", "http://*:*"];
        if (source === "https:" || source === "http:") return [`${source}//*:*`];
        if (/^['"]/.test(source) || /^(?!https?:)[a-z][a-z0-9+.-]*:(?!\d|\*)/.test(source)) return [];
        const at = given.indexOf("://");
        const [host = "", ...path] = given.slice(at < 0 ? 0 : at + 3).split("/");
        const below = path.join("/");
        // CSP: a path that ends in "/" holds everything below it, any other is that one address.
        const rest = below ? `/${below}${below.endsWith("/") ? "*" : ""}` : "";
        return [`${at < 0 ? "https" : source.slice(0, at)}://${host}${rest}`];
      }),
    ),
  ];
}

/** frame-ancestors, report-uri, report-to and sandbox are ignored in a <meta> policy. */
const HEADER_ONLY = ["frame-ancestors", "report-uri", "report-to", "sandbox"];

export function parseCsp(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of text.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!out.has(key)) out.set(key, sources); // the first occurrence wins, as in browsers
  }
  return out;
}

function toMap(config: CspConfig): Map<string, string[]> {
  if (config === "strict") return new Map(Object.entries(STRICT_CSP).map(([k, v]) => [k, [...v]]));
  if (typeof config === "string") return parseCsp(config);
  return new Map(
    Object.entries(config).map(([k, v]) => [
      k.toLowerCase(),
      Array.isArray(v) ? [...v] : v.trim().split(/\s+/).filter(Boolean),
    ]),
  );
}

export function serializeCsp(map: Map<string, string[]>): string {
  return [...map].map(([name, sources]) => (sources.length ? `${name} ${sources.join(" ")}` : name)).join("; ");
}

/** The HTML parser turns CRLF and lone CR into LF before a script's text is hashed. */
export function normalizeForHash(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function cspHash(text: string): string {
  return `'sha256-${createHash("sha256").update(normalizeForHash(text), "utf8").digest("base64")}'`;
}

/**
 * Inline <script> (without src) and <style> contents of a document. Like the HTML tokenizer, a
 * script or style ends at the first `</script` / `</style`, so text in the bundle that merely
 * mentions a tag does not start a new element (bundlers escape `</script` inside JS).
 */
export function inlineBlocks(html: string): { scripts: string[]; styles: string[] } {
  const scripts: string[] = [];
  const styles: string[] = [];
  const open = /<(script|style)\b([^>]*)>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1]!.toLowerCase();
    const close = new RegExp(`</${tag}`, "i");
    const rest = html.slice(m.index + m[0].length);
    const end = close.exec(rest);
    const body = end ? rest.slice(0, end.index) : rest;
    const external = tag === "script" && /\bsrc\s*=/i.test(m[2] ?? "");
    if (!external && body.length > 0) (tag === "script" ? scripts : styles).push(body);
    open.lastIndex = m.index + m[0].length + (end ? end.index : rest.length);
  }
  return { scripts, styles };
}

/**
 * The policy for this index.html: the configured directives plus hashes of its inline scripts
 * and styles. A directive the app left out is derived from default-src first, so adding hashes
 * never drops sources the app allowed. A directive with 'unsafe-inline' stays as it is: hashes
 * would switch 'unsafe-inline' off (CSP2) and break inline styles the app relies on.
 */
export function buildCsp(
  config: CspConfig,
  html: string,
): { policy: string; scripts: number; styles: number; warnings: string[] } {
  const map = toMap(config);
  const warnings: string[] = [];
  for (const name of HEADER_ONLY) {
    if (map.delete(name))
      warnings.push(`security.csp: ${name} has no effect in a <meta> policy; set it as a server header on the web`);
  }
  const { scripts, styles } = inlineBlocks(html);
  const add = (directive: string, blocks: string[]) => {
    if (blocks.length === 0) return;
    let sources = map.get(directive);
    if (!sources) {
      sources = [...(map.get("default-src") ?? ["'self'"])];
      map.set(directive, sources);
    }
    if (sources.includes("'unsafe-inline'")) {
      if (directive.startsWith("script-src"))
        warnings.push(`security.csp: ${directive} has 'unsafe-inline'; inline scripts are not hashed`);
      return;
    }
    if (sources.includes("'none'")) sources.splice(sources.indexOf("'none'"), 1);
    for (const hash of new Set(blocks.map(cspHash))) if (!sources.includes(hash)) sources.push(hash);
  };
  add("script-src", scripts);
  add("style-src", styles);
  // A CSP3 engine (iOS 16+, Chromium) checks <script> and <style> against the -elem directive when there is one.
  if (map.has("script-src-elem")) add("script-src-elem", scripts);
  if (map.has("style-src-elem")) add("style-src-elem", styles);
  return { policy: serializeCsp(map), scripts: scripts.length, styles: styles.length, warnings };
}

export function validateCsp(raw: unknown): CspConfig | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "string" && raw.trim()) return raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [name, value] of Object.entries(raw)) {
      const ok = typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string"));
      if (!ok || !/^[a-z-]+$/i.test(name))
        throw new CliError(`security.csp.${name} must be a source list (string or string[])`);
    }
    return raw as CspDirectives;
  }
  throw new CliError(`security.csp must be "strict", a policy string, or a directive map`);
}

const CSP_META = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy/i;

/**
 * Inserts the policy near the top of <head>: right after `<meta charset>` when there is one (so
 * the charset stays in the first 1024 bytes a browser scans), else first. Either way it comes
 * before the inlined styles and the bundle; only init.js may precede it, which 'self' allows.
 */
export function injectCspMeta(html: string, policy: string): string {
  if (CSP_META.test(html)) {
    throw new CliError(
      "index.html already has a Content-Security-Policy <meta>; remove it or drop security.csp from akan-native.config.ts",
    );
  }
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">`;
  const head = /<head[\s>]/i.exec(html);
  const headEnd = head ? html.indexOf(">", head.index) : -1;
  if (headEnd < 0) throw new CliError("index.html has no <head> for the Content-Security-Policy <meta>");
  const afterHead = headEnd + 1;
  const rest = html.slice(afterHead);
  const charset = /<meta\b[^>]*\bcharset\s*=[^>]*>/i.exec(rest);
  // The policy must come before anything it governs: styles, links and scripts other than init.js.
  const governed = /<(?:style|link)\b|<script\b(?![^>]*__akan_native\/init\.js)/i.exec(rest);
  const at =
    charset && (!governed || charset.index < governed.index)
      ? afterHead + charset.index + charset[0].length
      : afterHead;
  return html.slice(0, at) + tag + html.slice(at);
}

/** True when the source index.html brings its own policy (left alone when security.csp is unset). */
export function hasCspMeta(html: string): boolean {
  return CSP_META.test(html);
}

/** @internal What `security.shell.externalSchemes` takes for the URL patterns of an opener scope; `never` can not leave an app. */
export function openSchemes(patterns: readonly string[]): { external: string[]; never: string[] } {
  const named = [...new Set(patterns.flatMap((pattern) => schemeOf(pattern) ?? []))];
  const never = named.filter((scheme) => NEVER_EXTERNAL_SCHEMES.includes(scheme));
  return { external: named.filter((scheme) => !EXTERNAL_SCHEMES.includes(scheme) && !never.includes(scheme)), never };
}

/**
 * security.shell.externalSchemes (L0): lowercase URL schemes the shell may also hand to the OS.
 * Schemes that reach local files, run script or name the app itself can never be added.
 */
export function validateExternalSchemes(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new CliError("security.shell.externalSchemes must be an array of URL schemes");
  for (const scheme of raw) {
    if (typeof scheme !== "string" || !/^[a-z][a-z0-9+.-]*$/.test(scheme)) {
      throw new CliError(
        `security.shell.externalSchemes: ${JSON.stringify(scheme)} is not a lowercase URL scheme (write "sms", not "sms:")`,
      );
    }
    if (NEVER_EXTERNAL_SCHEMES.includes(scheme))
      throw new CliError(
        `security.shell.externalSchemes: ${scheme}: links can never leave the app (${NEVER_EXTERNAL_SCHEMES.join(", ")})`,
      );
  }
  return [...new Set(raw as string[])];
}
