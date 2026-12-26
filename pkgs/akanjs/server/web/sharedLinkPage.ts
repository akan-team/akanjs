import { shareTargetParams } from "../../common/shareTargetParams";
import { ScriptPolicy } from "../scriptPolicy";

const KEPT_ITEMS = 20;

/**
 * What a share to an installed web app is answered with: a page that puts the shared text into the browser's storage
 * and goes on to the same address without it. So it outlives a sign-in on the way, and stays out of the page's
 * address, the history and what the page reports of itself. The server keeps nothing.
 */
export class SharedLinkPage {
  static readonly script = `(() => {
  const names = ${JSON.stringify(shareTargetParams)};
  const at = new URL(location.href);
  const item = { id: crypto.randomUUID?.() ?? Date.now() + "-" + Math.random().toString(36).slice(2), at: Date.now() };
  let found = false;
  for (const key of Object.keys(names)) {
    const value = at.searchParams.get(names[key]);
    if (value?.trim()) {
      item[key] = value;
      found = true;
    }
    at.searchParams.delete(names[key]);
  }
  try {
    const kept = JSON.parse(localStorage.getItem("akan:incoming") ?? "[]");
    if (found) localStorage.setItem("akan:incoming", JSON.stringify([...(Array.isArray(kept) ? kept : []), item].slice(-${KEPT_ITEMS})));
  } catch {}
  location.replace(at.href);
})()`;
  static readonly #headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src ${ScriptPolicy.hashOf(SharedLinkPage.script)}; frame-ancestors 'none'; base-uri 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "no-referrer",
  };

  static answer(req: Request, url: URL): Response | null {
    if (req.method !== "GET" || !Object.values(shareTargetParams).some((name) => url.searchParams.has(name)))
      return null;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title></title></head><body><script>${SharedLinkPage.script}</script></body></html>`;
    return new Response(html, { headers: SharedLinkPage.#headers });
  }
}
