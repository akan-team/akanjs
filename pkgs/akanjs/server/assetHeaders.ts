import { type DocumentPolicy, isOff, ScriptPolicy, type ScriptPolicySources } from "./scriptPolicy";

export interface AssetHeaderOptions {
  contentType: string;
  cacheControl?: string;
  anyOrigin?: boolean;
}

// nosniff: Bun.file().type falls back to octet-stream, and a sniffing browser may run a public/ file as script.
// Referrer-Policy: paths carry ids. X-Frame-Options (HTML only): stops clickjacking of cookie-authenticated pages.
export const applySecurityHeaders = (
  headers: Headers,
  { html = false, scripts, directives }: { html?: boolean; scripts?: ScriptPolicySources; directives?: string } = {},
): Headers => {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (!html) return headers;
  headers.set("X-Frame-Options", "SAMEORIGIN");
  return ScriptPolicy.apply(headers, scripts, directives ? { directives, own: true } : htmlContentSecurityPolicy());
};

export { isOff };

//? A build's file is named for what it holds, but for the one of every text of a locale (`currentTextsUrlOf`): each build
//? writes that anew, and a cache that kept it would give an older build's texts to a tab waiting for the newest.
export const builtFileCacheControl = (pathname: string): string =>
  /\/_akan\/dict\/[^/]+\.json$/.test(pathname) ? "no-cache" : "public, max-age=31536000, immutable";

//? base-uri: an injected <base> would re-point the root-relative module scripts and import map at another origin.
export const DEFAULT_HTML_CONTENT_SECURITY_POLICY = "frame-ancestors 'self'; base-uri 'self'";

export const htmlContentSecurityPolicy = (raw = process.env.AKAN_CONTENT_SECURITY_POLICY?.trim()): DocumentPolicy => {
  if (!raw || /[\r\n]/.test(raw)) return { directives: DEFAULT_HTML_CONTENT_SECURITY_POLICY, own: true };
  return { directives: isOff(raw) ? null : raw, own: false };
};

export const DEFAULT_STRICT_TRANSPORT_SECURITY = "max-age=31536000";

// Browsers ignore the header over plain HTTP, on an IP-literal host and behind a certificate error.
export const strictTransportSecurity = (raw = process.env.AKAN_HSTS?.trim()): string | null => {
  if (!raw || /[\r\n]/.test(raw)) return DEFAULT_STRICT_TRANSPORT_SECURITY;
  return isOff(raw) ? null : raw;
};

//? With buffering off, the default of its Kubernetes ingress, nginx passes a response on a few KB at a time, and the next
//? piece of a script waits behind every picture asked for after it. It takes this header over its own setting.
const isReadWhole = (contentType: string) => /^(?:text|application)\/(?:javascript|css)\b/.test(contentType);

// `anyOrigin` is for public files a page elsewhere may load: a font is always fetched in CORS mode, so an MCP view,
// which has no origin of its own, could not use one without it.
export const assetHeaders = ({ contentType, cacheControl, anyOrigin }: AssetHeaderOptions): Headers => {
  const headers = new Headers({ "Content-Type": contentType });
  if (cacheControl) headers.set("Cache-Control", cacheControl);
  if (anyOrigin) headers.set("Access-Control-Allow-Origin", "*");
  if (isReadWhole(contentType)) headers.set("X-Accel-Buffering", "yes");
  return applySecurityHeaders(headers);
};

//? A CDN caches a 404 that names no policy (Cloudflare: 3 minutes on `.js`), so one replica's 404 for a chunk would
//? be served for the replicas that have it.
export const missingAssetResponse = (): Response =>
  new Response("Not Found", {
    status: 404,
    headers: assetHeaders({ contentType: "text/plain; charset=utf-8", cacheControl: "no-store" }),
  });
