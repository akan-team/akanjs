import { lookup } from "node:dns/promises";
import { TrustedProxy } from "akanjs/common";
import { PinnedTarget, type ResolvedAddress } from "../pinnedTarget";
import { OAuthRedirect } from "./OAuthRedirect";
import { OAuthRegistration } from "./OAuthRegistration";
import type { OAuthClientRecord, OAuthRedirectPolicy } from "./oauthTypes";

export interface OAuthClientIdMetadataResult {
  client: OAuthClientRecord;
  /** From `Cache-Control` max-age (else `defaultTtlMs`), clamped to `minTtlMs`..`maxTtlMs`. */
  ttlMs: number;
}

/**
 * `refused`: the client's host answered, with no document or with one this server does not take. `unreachable`: it could
 * not be asked, which says nothing about the client, so what was read before still stands.
 */
export type OAuthClientIdMetadataRead =
  | ({ ok: true } & OAuthClientIdMetadataResult)
  | { ok: false; reason: "refused" | "unreachable" };

export type OAuthAddressLookup = (hostname: string) => Promise<{ address: string }[]>;

export type OAuthDocumentFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OAuthClientIdMetadataFetchOptions extends OAuthRedirectPolicy {
  fetchImpl?: OAuthDocumentFetch;
  /** SSRF check: every resolved address must be public. Default: system resolver; `false` trusts the name alone. */
  resolve?: OAuthAddressLookup | false;
}

// draft-ietf-oauth-client-id-metadata-document: an HTTPS `client_id` hosts the client's own registration.
export class OAuthClientIdMetadata {
  static readonly maxBytes = 64 * 1024;
  static readonly timeoutMs = 5_000;
  static readonly defaultTtlMs = 3_600_000;
  static readonly minTtlMs = 60_000;
  static readonly maxTtlMs = 86_400_000;
  //? The host says that it has no such client. Any other error status is its outage, or a firewall's in between.
  static readonly #gone = new Set([404, 410]);

  /** §3: an `https` URL with a path component, and nothing a URL could smuggle credentials or a fragment in. */
  static isDocumentUrl(clientId: string): boolean {
    const url = OAuthRedirect.parse(clientId);
    return !!url && url.protocol === "https:" && url.pathname !== "/" && !url.username && !url.password;
  }

  // SSRF: this judges the name alone; `fetch` then connects to an address it checked.
  static isFetchable(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    if (url.port) return false;
    if (host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
    if (!host.includes(".")) return false;
    return !/\.(?:localhost|local|internal|lan|home|arpa)$/.test(host);
  }

  // Closes a public name parked on a private address, which `isFetchable` cannot see.
  static async resolvesPublicly(hostname: string, resolve: OAuthAddressLookup = OAuthClientIdMetadata.#lookup) {
    return !!(await OAuthClientIdMetadata.#publicAddressesOf(hostname, resolve))?.length;
  }

  /** `null` for a name with a private address among its own; none for one that does not resolve just now. */
  static async #publicAddressesOf(
    hostname: string,
    resolve: OAuthAddressLookup = OAuthClientIdMetadata.#lookup,
  ): Promise<ResolvedAddress[] | null> {
    const addresses = await resolve(hostname).catch(() => []);
    return addresses.some(({ address }) => TrustedProxy.isPrivateAddress(address)) ? null : addresses;
  }

  /** `read` for a caller that needs no reason. */
  static async fetch(
    clientId: string,
    options: OAuthClientIdMetadataFetchOptions = {},
  ): Promise<OAuthClientIdMetadataResult | null> {
    const read = await OAuthClientIdMetadata.read(clientId, options);
    return read.ok ? { client: read.client, ttlMs: read.ttlMs } : null;
  }

  static async read(
    clientId: string,
    { fetchImpl = fetch as OAuthDocumentFetch, resolve, ...policy }: OAuthClientIdMetadataFetchOptions = {},
  ): Promise<OAuthClientIdMetadataRead> {
    const refused = { ok: false, reason: "refused" } as const;
    const unreachable = { ok: false, reason: "unreachable" } as const;
    const url = OAuthRedirect.parse(clientId);
    if (!url || !OAuthClientIdMetadata.isDocumentUrl(clientId) || !OAuthClientIdMetadata.isFetchable(url))
      return refused;
    const addresses = resolve === false ? [] : await OAuthClientIdMetadata.#publicAddressesOf(url.hostname, resolve);
    if (!addresses) return refused;
    if (resolve !== false && !addresses.length) return unreachable;
    const target = PinnedTarget.of(url, addresses);
    const res = await fetchImpl(target.url, {
      headers: { accept: "application/json", ...target.headers },
      ...(target.tls ? { tls: target.tls } : {}),
      // A redirect could re-point the fetch anywhere, including inward; the document lives where the id says.
      redirect: "error",
      signal: AbortSignal.timeout(OAuthClientIdMetadata.timeoutMs),
    }).catch(() => null);
    if (!res?.ok) return res && OAuthClientIdMetadata.#gone.has(res.status) ? refused : unreachable;
    if (Number(res.headers.get("content-length")) > OAuthClientIdMetadata.maxBytes) return refused;
    const text = await OAuthClientIdMetadata.#readCapped(res).catch(() => null);
    if (text === null) return unreachable;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return refused;
    }
    const client = OAuthClientIdMetadata.validate(clientId, json, policy);
    return client ? { ok: true, client, ttlMs: OAuthClientIdMetadata.#ttl(res.headers.get("cache-control")) } : refused;
  }

  // §4 MUSTs, plus public clients only: `private_key_jwt` needs a JWKS the token endpoint does not read.
  static validate(clientId: string, json: unknown, policy: OAuthRedirectPolicy = {}): OAuthClientRecord | null {
    if (!json || typeof json !== "object" || Array.isArray(json)) return null;
    const doc = json as Record<string, unknown>;
    if (doc.client_id !== clientId) return null;
    if (typeof doc.client_name !== "string" || !doc.client_name.trim()) return null;
    const redirectUris = doc.redirect_uris;
    if (!Array.isArray(redirectUris) || !redirectUris.length) return null;
    if (!redirectUris.every((uri) => typeof uri === "string" && OAuthRedirect.isRegistrable(uri, policy))) return null;
    if ((doc.token_endpoint_auth_method ?? "none") !== "none") return null;
    //? A document names its own grants, so it is granted only those the token endpoint serves; one that names none gets
    //? them all, as a client that registers does.
    const named = Array.isArray(doc.grant_types) ? (doc.grant_types as unknown[]) : [];
    const grantTypes = named.length
      ? [
          ...new Set(
            named.filter((g): g is string => typeof g === "string" && OAuthRegistration.grantTypes.includes(g)),
          ),
        ]
      : [...OAuthRegistration.grantTypes];
    return {
      clientId,
      clientName: doc.client_name.trim(),
      redirectUris: redirectUris as string[],
      grantTypes,
      tokenEndpointAuthMethod: "none",
      source: "metadataDocument",
    };
  }

  // A chunked body states no length, so the cap is counted as it arrives and the stream cancelled past it; what is left
  // is no document, like a body with nothing in it.
  static async #readCapped(res: Response): Promise<string> {
    const reader = res.body?.getReader();
    if (!reader) return "";
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > OAuthClientIdMetadata.maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "";
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  // Same deadline as the fetch: a resolver that hangs is a fetch that hangs.
  static readonly #lookup: OAuthAddressLookup = async (hostname) =>
    await Promise.race([
      lookup(hostname, { all: true }),
      new Promise<{ address: string }[]>((resolve) =>
        setTimeout(() => resolve([]), OAuthClientIdMetadata.timeoutMs).unref(),
      ),
    ]);

  static #ttl(cacheControl: string | null): number {
    const maxAge = /max-age=(\d+)/.exec(cacheControl ?? "")?.[1];
    const ms = maxAge ? Number(maxAge) * 1000 : OAuthClientIdMetadata.defaultTtlMs;
    return Math.min(Math.max(ms, OAuthClientIdMetadata.minTtlMs), OAuthClientIdMetadata.maxTtlMs);
  }
}
