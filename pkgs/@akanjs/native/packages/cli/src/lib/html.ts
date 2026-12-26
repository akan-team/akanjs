export const INIT_SCRIPT_PATH = "__akan_native/init.js";

/** The documents of a web bundle as the app serves them, by their path in it: the init script and the policy are in. */
export type WebPages = Record<string, string>;

/**
 * Inserts `<script src="/__akan_native/init.js">` as the first element of <head> (IN-3).
 * A classic, non-async script runs before the inlined module bundle, so the
 * boot data is ready synchronously.
 */
export function injectInitScript(html: string, base = "/"): string {
  const src = `${base.endsWith("/") ? base : `${base}/`}${INIT_SCRIPT_PATH}`;
  // Only a real tag counts: the inlined bundle may mention the path in plain text.
  if (/<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*__akan_native\/init\.js/i.test(html)) return html;
  const tag = `<script src="${src}"></script>`;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return insertAt(html, head.index + head[0].length, tag);
  const root = /<html(\s[^>]*)?>/i.exec(html);
  if (root) return insertAt(html, root.index + root[0].length, `<head>${tag}</head>`);
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype) return insertAt(html, doctype.index + doctype[0].length, tag);
  return tag + html;
}

/**
 * Dev builds (architecture review stage 5, an always-on error path; RN JsErrorHandler): errors of the
 * page before @akanjs/native/core runs (a bundle that fails to parse or throws at the top) would reach no log.
 * This collects them in `__AKAN_NATIVE__.early`; core sends them to the host log when it loads
 * (runtime.ts flushEarlyErrors). If core never loads, the page reports them itself after 5 s: to the
 * desktop host over /__akan_native/ipc, to iOS over the message handler, and on Android to logcat (the
 * WebView's console already goes there). The first error keeps its stack; later ones their message.
 */
export const EARLY_ERRORS_SCRIPT =
  `(function(){var g=window.__AKAN_NATIVE__;if(!g||g.early)return;var list=g.early=[];` +
  // WebKit's stack has no message line (V8's starts with it): put "Name: message" first once.
  `function full(v){if(!v||typeof v!=="object")return String(v);var h=(v.name||"Error")+": "+v.message;return v.stack?(v.stack.indexOf(h)===0?v.stack:h+"\\n"+v.stack):h}` +
  `function add(kind,v){if(!g.early||list.length>=50)return;list.push(kind+": "+(list.length===0?full(v):v&&v.message||String(v)))}` +
  `addEventListener("error",function(e){add("error",e.error||e.message)});` +
  `addEventListener("unhandledrejection",function(e){add("unhandled rejection",e.reason)});` +
  `setTimeout(function(){if(!g.early||!list.length)return;var m="[before runtime] the page failed before @akanjs/native/core started:\\n"+list.join("\\n");` +
  `var r=JSON.stringify({v:1,id:1,plugin:"$console",method:"error",args:{message:m}});g.early=null;try{` +
  `if(window.webkit&&webkit.messageHandlers&&webkit.messageHandlers.akanNative)webkit.messageHandlers.akanNative.postMessage(r);` +
  `else if(g.platform!=="android")fetch("/__akan_native/ipc",{method:"POST",headers:{"content-type":"application/json","x-akan-native-ipc":"1"},referrerPolicy:"same-origin",body:r});` +
  `else console.error(m)}catch(_){}},5000)})()`;

/** Puts the early error collector right after the init.js tag (dev builds). */
export function injectEarlyErrors(html: string): string {
  const opening = /<script\b/gi;
  for (let m = opening.exec(html); m; m = opening.exec(html)) {
    const tagEnd = html.indexOf(">", m.index);
    if (tagEnd < 0) break;
    let closeAt = tagEnd + 1;
    while (closeAt < html.length && /\s/.test(html.charAt(closeAt))) closeAt += 1;
    const closeEnd = closeAt + "</script>".length;
    if (html.slice(closeAt, closeEnd).toLowerCase() === "</script>" && loadsInitScript(html.slice(m.index, tagEnd)))
      return insertAt(html, closeEnd, `<script>${EARLY_ERRORS_SCRIPT}</script>`);
    opening.lastIndex = tagEnd + 1;
  }
  return html;
}

function loadsInitScript(tag: string): boolean {
  for (const src of tag.matchAll(/\bsrc\s*=\s*["']?([^"'\s>]*)/gi))
    if (/__akan_native\/init\.js/i.test(src[1] ?? "")) return true;
  return false;
}

function insertAt(text: string, index: number, insert: string): string {
  return text.slice(0, index) + insert + text.slice(index);
}

/**
 * `<script src>` that names another origin (IN-2): the app cannot start without the network, and the code it runs was
 * not in the build. A script of the web folder itself, such as a bundler's chunk, is served with the page.
 */
export function findExternalScripts(html: string): string[] {
  const found: string[] = [];
  const re = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const src = m[1] ?? m[2] ?? m[3] ?? "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) found.push(src);
  }
  return found;
}
