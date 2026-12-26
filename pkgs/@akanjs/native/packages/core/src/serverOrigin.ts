// Which servers an app's config names (native.allowedServerOrigins): the page asks for setServerOrigin, the desktop host
// for push. Free of imports: a page's first script reads it before the bundle runs (akanjs base/serverOrigin.ts).

//? A label, not a dotted run: `https://*.example.com` must never cover `https://evil.com.example.com`.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The origin `value` names: an http(s) URL with no user, path, query or hash; `null` for anything else. */
export function parseServerOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return url.href === `${url.origin}/` ? url.origin : null;
}

/** An https origin, exact or `https://*.<domain>`, which stands for one more label of `<domain>`. */
export function isServerOriginPattern(pattern: string): boolean {
  const exact = parseServerOrigin(pattern.replace(/^https:\/\/\*\./, "https://"));
  return !!exact?.startsWith("https://") && !exact.includes("*");
}

export function serverOriginMatches(origin: string, pattern: string): boolean {
  if (!isServerOriginPattern(pattern)) return false;
  const wildcard = pattern.startsWith("https://*.");
  const base = new URL(wildcard ? pattern.replace("*.", "") : pattern);
  if (!wildcard) return base.origin === origin;
  const url = new URL(origin);
  const suffix = `.${base.hostname}`;
  if (url.protocol !== base.protocol || url.port !== base.port || !url.hostname.endsWith(suffix)) return false;
  return LABEL.test(url.hostname.slice(0, -suffix.length));
}
