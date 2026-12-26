import { AppHosts } from "akanjs/common";
import { ForwardedPrefix } from "../../signal/forwardedPrefix";
import type { McpAuthResource } from "./McpAuth";

export interface McpAuthSiteProps {
  req: Request;
  path: string;
  /** `McpAuthOption.resolve`'s answer for this request. */
  named: McpAuthResource | null;
  pinned?: string;
  authorizationServers?: string[];
  /** A shelf's root: its tokens pass here too, as a shelf serves a subset of the root's tools under the same guards. */
  root: McpAuthSite | null;
}

/** The resource one request is addressed to: the one `resolve` named, else the pinned one, else the URL it claims. */
export class McpAuthSite {
  readonly #props: McpAuthSiteProps;

  constructor(props: McpAuthSiteProps) {
    this.#props = props;
  }

  get named() {
    return this.#props.named;
  }

  get resource(): string {
    return this.#fixed ?? this.urlOf(this.#props.path);
  }

  //? The pinned resource stays an audience beside a named one: a server calling its own tenants holds one token for all.
  get audiences(): string[] {
    const { pinned, root } = this.#props;
    return [this.resource, ...(pinned ? [pinned] : []), ...(root?.audiences ?? [])];
  }

  // Security: a resolver that names none leaves the fixed ones in force, so it cannot open a host to anonymous callers.
  get authorizationServers(): string[] {
    const { named, authorizationServers } = this.#props;
    return named?.authorizationServers?.length ? named.authorizationServers : (authorizationServers ?? []);
  }

  // A fixed resource wins: it is what the authorization server issued `aud` for, so no request outranks it.
  get origin(): string {
    if (this.#fixed) {
      try {
        return new URL(this.#fixed).origin;
      } catch {
        // A resource that is not a URL is a misconfiguration the metadata document already exposes verbatim.
      }
    }
    return McpAuthSite.#claimedOrigin(this.#props.req);
  }

  get answers(): boolean {
    if (this.#fixed) return true;
    const host = URL.parse(McpAuthSite.#claimedOrigin(this.#props.req))?.host;
    return !!host && AppHosts.isRebindSafe(host);
  }

  //? Under a host's path the client's URL has the path in it, and the host serves this app's well-known document
  //? below that path, not at the origin's root where RFC 9728 would look: the challenge names where it is.
  urlOf(path: string): string {
    return new URL((ForwardedPrefix.of(this.#props.req) ?? "") + path, this.origin).href;
  }

  get #fixed(): string | undefined {
    return this.#props.named?.resource ?? this.#props.pinned;
  }

  // Behind a proxy `req.url` is the internal host, while `aud` names the URL the client used. `x-forwarded-host` is
  // only as trustworthy as the edge (a direct caller can forge it), hence `origin` prefers a fixed resource.
  static #claimedOrigin(req: Request) {
    const url = new URL(req.url);
    const forwarded = (header: string) => req.headers.get(header)?.split(",")[0]?.trim();
    const host = forwarded("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
    return `${forwarded("x-forwarded-proto") ?? url.protocol.replace(":", "")}://${host}`;
  }
}
