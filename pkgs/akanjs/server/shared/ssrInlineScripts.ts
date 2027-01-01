import type { AkanTheme } from "akanjs/fetch";
import { ScriptPolicy } from "../scriptPolicy";
import { earlyInputSource } from "./earlyInput";
import { goneScriptsSource } from "./goneScripts";
import { HeadSplice } from "./headSplice";
import { leftPageSource } from "./leftPage";
import type { SsrLateRedirect } from "./ssrTypes";
import { streamedPartsSource } from "./streamedParts";

export type InlineRscChunk = readonly [1, string] | readonly [3, string];

export interface SsrBootstrapData {
  /** Marks the data blocks this response wrote after its HTML, so text a page echoed is never read as one. */
  token: string;
  modules: string[];
  routeState?: string;
  notFound?: boolean;
  /** The page dictionary file, or where the dictionary is cut by route the route's files, comma-separated. */
  dictionaryUrl?: string;
  importMapKey?: string;
  prefix?: { api: string; ws: string };
  /**
   * Whether this server names its session cookie `__Host-`, where the page's build has it otherwise. Over plain HTTP some
   * browsers keep no such cookie, so the page tries one first, under a name of its own since tabs that load together
   * share the jar, and goes by the plain name where it is dropped.
   */
  hostCookies?: boolean;
  /** When this HTML was drawn, in milliseconds: what `useNow` answers until React has taken it over. */
  drawnAt?: number;
  /** When the build that drew it was made, in milliseconds: a server of a later one names its own as it refuses a call. */
  builtAt?: number;
  /** `signedInPeople` of the session this HTML was asked for with; left out for a visitor, whose page a cache may share. */
  drawnFor?: string;
  /** The `signOutsKeyOf` count that came with that session. */
  signOuts?: number;
}

export interface SsrHeadScriptOptions {
  bootstrap?: SsrBootstrapData;
  /** Dev only: the registry shim and the HMR client, which load modules themselves and so run under the nonce. */
  devInline?: string;
  nonce?: string;
  importmap?: Record<string, string>;
  modulePreloads: string[];
  chunkPreloads?: string[];
  theme?: AkanTheme;
  injectThemeInitScript?: boolean;
}

export function encodeInlineRscChunk(chunk: Uint8Array): InlineRscChunk {
  try {
    return [1, new TextDecoder("utf-8", { fatal: true }).decode(chunk)];
  } catch {
    return [3, Buffer.from(chunk).toString("base64")];
  }
}

//? A data block is script text to the tokenizer whatever its type: `</script` ends it and `<!--` followed by `<script`
//? keeps a later `</script>` from ending it. JSON has `<`, `>` and `&` only inside strings, where an escape reads the same.
function htmlEscapeJson(json: string): string {
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const dataTag = (token: string, json: string) =>
  `<script type="application/json" data-akan="${escapeHtmlAttr(token)}">${json}</script>`;

export function createInlineRscScript(chunk: Uint8Array, token = ""): string {
  const [type, data] = encodeInlineRscChunk(chunk);
  return dataTag(token, `[${type},${htmlEscapeJson(JSON.stringify(data))}]`);
}

export function createSoftRedirectScript(redirect: SsrLateRedirect, token = ""): string {
  const method = redirect.method === "push" ? "assign" : "replace";
  const fallback = `<noscript><meta http-equiv="refresh" content="0;url=${escapeHtmlAttr(redirect.location)}"></noscript>`;
  return `${fallback}${dataTag(token, htmlEscapeJson(JSON.stringify(["redirect", method, redirect.location])))}`;
}

export class SsrInlineScripts {
  //* The one executable script of a document: static, so the policy names it by hash. It runs first in <head>, ahead
  //* of every module script (RSDW client.browser needs the shims at module init), and reads the response's values from
  //* the data block written before it. `__AKAN_FLUSH__` reads the data blocks a later `flushTag` follows: the start,
  //* where it adds the bootstrap modules as scripts, Flight chunks, a late redirect, and the end.
  //? Blocks are found by the response's token, never by position: a browser extension adds elements of its own
  //? between the ones the parser is still writing.
  //? `import()` in a script the parser inserted is refused under 'strict-dynamic' unless that script carries the
  //? response's nonce, so the chunk loader imports through `__AKAN_IMPORT__`, which the bootstrap module sets.
  static readonly #bootstrapSource = `(function(){
  var block = document.currentScript;
  do { block = block.previousElementSibling; } while (block && block.type !== "application/json");
  var d = JSON.parse(block.textContent);
  var registry = new Map();
  function load(id) {
    var cached = registry.get(id);
    if (cached) return cached;
    var p = self.__AKAN_IMPORT__ ? self.__AKAN_IMPORT__(id) : import(id);
    registry.set(id, p);
    return p;
  }
  self.__webpack_chunk_load__ = load;
  self.__webpack_require__ = function(id) {
    var p = registry.get(id);
    if (!p) throw new Error("[rscClient] module not loaded: " + id);
    return p;
  };
  self.__webpack_require__.u = function(chunkId) { return chunkId; };
  self.__webpack_get_script_filename__ = function(chunkId) { return chunkId; };
  self.__RSC_CHUNKS__ = [];
  self.__RSC_CLOSED__ = false;
  self.__RSC_PUSH__ = function(type,data){ self.__RSC_CHUNKS__.push([type,data]); };
  self.__RSC_CLOSE__ = function(){ self.__RSC_CLOSED__ = true; };
  if (d.routeState) self.__AKAN_RSC_INITIAL_STATE__ = d.routeState;
  if (d.notFound) self.__AKAN_RSC_INITIAL_NOT_FOUND__ = true;
  if (d.dictionaryUrl) self.__AKAN_DICT_URL__ = d.dictionaryUrl;
  if (d.importMapKey) self.__AKAN_IMPORT_MAP_KEY__ = d.importMapKey;
  if (d.prefix) self.__AKAN_PREFIX__ = d.prefix;
  if (d.hostCookies === false) self.__AKAN_HOST_COOKIES__ = false;
  if (d.hostCookies) try {
    var tried = "__Host-akan" + Math.random().toString(36).slice(2) + "=";
    document.cookie = tried + "1; Path=/; Secure";
    if (document.cookie.includes(tried)) self.__AKAN_HOST_COOKIES__ = true;
    document.cookie = tried + "; Path=/; Secure; Max-Age=0";
  } catch (e) {}
  if (d.drawnAt) self.__AKAN_DRAWN_AT__ = d.drawnAt;
  if (d.builtAt) self.__AKAN_BUILT_AT__ = d.builtAt;
  if (d.drawnFor) self.__AKAN_DRAWN_FOR__ = d.drawnFor;
  if (d.signOuts) self.__AKAN_SIGN_OUTS__ = d.signOuts;
  if (d.modules.length) {${earlyInputSource}}
  ${leftPageSource}
  ${goneScriptsSource}
  ${streamedPartsSource}
  var isDue = false;
  var begun = 0;
  var begin = function(){
    for (; isDue && begun < d.modules.length; begun++) {
      var s = document.createElement("script");
      s.type = "module";
      s.async = false;
      s.src = d.modules[begun];
      s.onerror = whenGone;
      document.head.appendChild(s);
    }
  };
  if (d.themeInit) try {
    if (!document.cookie.match(/(?:^|;\\s*)theme=([^;]+)/)) {
      var dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    }
  } catch (e) {}
  self.__AKAN_FLUSH__ = function(){
    var blocks = document.querySelectorAll('script[data-akan="' + d.token + '"]');
    for (var i = 0; i < blocks.length; i++) {
      blocks[i].removeAttribute("data-akan");
      var v = JSON.parse(blocks[i].textContent);
      if (v[0] === "redirect") {
        if (self.__AKAN_LATE_REDIRECT__) self.__AKAN_LATE_REDIRECT__(v[1], v[2]);
        else window.location[v[1]](v[2]);
      } else if (v[0] === "end") {
        self.__RSC_CLOSE__();
        self.__AKAN_SHOW_PARTS__();
        begin();
      } else if (v[0] === "start") {
        isDue = true;
        if (hasLatePart()) whenPaused(begin);
        else begin();
      } else self.__RSC_PUSH__(v[0], v[1]);
    }
  };
})();`;
  static readonly bootstrap = SsrInlineScripts.#bootstrapSource.replace(/\n\s*/g, "");

  //? Removed before hydration: React would take the first <script> in <head> for a `.head()`'s own script.
  static readonly bootAttr = "data-akan-boot";
  static readonly flushTag = "<script>self.__AKAN_FLUSH__()</script>";
  static readonly #staticHashes = [
    ScriptPolicy.hashOf(SsrInlineScripts.bootstrap),
    ScriptPolicy.hashOf("self.__AKAN_FLUSH__()"),
  ];
  static readonly #importmapHashes = new Map<string, string>();

  static startTags(token: string): string {
    return `${dataTag(token, '["start"]')}${SsrInlineScripts.flushTag}`;
  }

  static endTags(token: string): string {
    return `${dataTag(token, '["end"]')}${SsrInlineScripts.flushTag}`;
  }

  static importmapJson(importmap: Record<string, string> | undefined): string | null {
    if (!importmap || Object.keys(importmap).length === 0) return null;
    return htmlEscapeJson(JSON.stringify({ imports: importmap }));
  }

  static policyHashes(importmap?: Record<string, string>): string[] {
    const json = SsrInlineScripts.importmapJson(importmap);
    if (!json) return SsrInlineScripts.#staticHashes;
    let hash = SsrInlineScripts.#importmapHashes.get(json);
    if (!hash) {
      //? One per build, and per rebuild in dev: bounded so a long dev session keeps a handful.
      if (SsrInlineScripts.#importmapHashes.size >= 16) SsrInlineScripts.#importmapHashes.clear();
      hash = ScriptPolicy.hashOf(json);
      SsrInlineScripts.#importmapHashes.set(json, hash);
    }
    return [...SsrInlineScripts.#staticHashes, hash];
  }

  static #headTags(options: SsrHeadScriptOptions): string {
    const { bootstrap, devInline, nonce, importmap, modulePreloads, theme, injectThemeInitScript } = options;
    const themeInit = theme === "system" || (theme === undefined && injectThemeInitScript);
    const boot = SsrInlineScripts.bootAttr;
    const bootstrapTags = bootstrap
      ? `<script type="application/json" ${boot}>${htmlEscapeJson(
          JSON.stringify({ ...bootstrap, ...(themeInit ? { themeInit: 1 } : {}) }),
        )}</script><script ${boot}>${SsrInlineScripts.bootstrap}</script>`
      : "";
    const importmapJson = SsrInlineScripts.importmapJson(importmap);
    const importmapTag = importmapJson ? `<script type="importmap" ${boot}>${importmapJson}</script>` : "";
    const nonceAttr = nonce ? ` nonce="${escapeHtmlAttr(nonce)}"` : "";
    //? After the import map: a script that starts a module load before the map is parsed makes the browser ignore it.
    const devTag = devInline
      ? `<script${nonceAttr} ${boot}>${devInline.replace(/<\/script/gi, "<\\/script")}</script>`
      : "";
    return `${bootstrapTags}${importmapTag}${devTag}${SsrInlineScripts.#preloadTags(modulePreloads)}`;
  }

  static #preloadTags(modules: string[]): string {
    return modules.map((src) => `<link rel="modulepreload" href="${escapeHtmlAttr(src)}">`).join("");
  }

  // A stream splice, not a React <head> child: once any module fetch starts, the spec flips the document's
  // "allow-import-maps" bit and no later importmap is acquired.
  static injectIntoHead(stream: ReadableStream<Uint8Array>, options: SsrHeadScriptOptions): ReadableStream<Uint8Array> {
    const { theme } = options;
    const htmlTheme = theme && theme !== "css" && theme !== "system" ? theme : undefined;
    const tags = SsrInlineScripts.#headTags(options);
    const chunkTags = SsrInlineScripts.#preloadTags(options.chunkPreloads ?? []);
    if (!tags && !chunkTags && !htmlTheme) return stream;
    const htmlOpenRe = /<html(\s[^>]*)?>/i;

    const withHtmlTheme = (html: string): string => {
      if (!htmlTheme) return html;
      return html.replace(htmlOpenRe, (tag) => {
        if (/\sdata-theme\s*=/.test(tag)) return tag;
        return tag.replace(/>$/, ` data-theme="${escapeHtmlAttr(htmlTheme)}">`);
      });
    };

    return HeadSplice.into(stream, {
      afterOpen: tags,
      beforeClose: chunkTags,
      rewriteOpening: withHtmlTheme,
      //? A document with no <head> (an error shell) still calls the bootstrap script from its flush tags.
      withoutHead: (html) => tags + withHtmlTheme(html),
    });
  }
}
