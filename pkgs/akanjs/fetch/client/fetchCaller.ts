import { getEnv } from "akanjs/base";
import { type FetchPolicy, readSessionToken } from "akanjs/common";
import { cookieJar as requestCookieJar, headers as requestHeaders } from "../requestStorage";
import type { FetchBridge } from "./fetchClientTypes";
import { HttpClient } from "./httpClient";
import { forwardedVisitorHeaders, namesCaller, sameOrigin } from "./requestScope";
import { ViewBridge } from "./viewBridge";

/** Whom a client calls for, and how much of that the server a call goes to is told. */
export class FetchCaller {
  clientIp: string | null = null;
  /** Cloned toward another server: the request being served is this server's visitor, not that server's caller. */
  foreign = false;

  constructor(private readonly client: { readonly origin: string; readonly jwt: string | null }) {}

  headersOf(option?: FetchPolicy): Record<string, string> {
    const visitor = this.#forwardedVisitor(option);
    if (this.clientIp) visitor["x-real-ip"] = this.clientIp;
    const caller = HttpClient.callerHeaders(this.#ownOrigin(option), option?.origin ?? this.client.origin);
    return { ...this.#makeAuthHeaders(option), ...visitor, ...caller };
  }

  isNamedBy(headers: Record<string, string>, option?: FetchPolicy) {
    return namesCaller(headers, !this.foreign && this.#ownOrigin(option));
  }

  //? The host relays to the server that rendered the view, so a call aimed at any other server stays off the bridge.
  bridgeOf(origin?: string): FetchBridge | null {
    return origin || this.foreign ? null : ViewBridge.current;
  }

  #forwardedVisitor(option?: FetchPolicy): Record<string, string> {
    if (process.browser || !this.#forwardsVisitor(option)) return {};
    try {
      return getEnv().side === "server" ? forwardedVisitorHeaders(requestHeaders()) : {};
    } catch {
      return {};
    }
  }
  #ownOrigin(option?: FetchPolicy) {
    return !option?.origin || sameOrigin(option.origin, this.client.origin);
  }
  // Security: the request being rendered and the token `setJwt` holds belong to this server's visitor; a call aimed at
  // another server carries only the token its caller gave it, or the session would reach a server they never signed in to.
  #forwardsVisitor(option?: FetchPolicy) {
    return option?.forwardVisitor !== false && !this.foreign && this.#ownOrigin(option);
  }
  #makeAuthHeaders(option?: FetchPolicy): Record<string, string> {
    if (option?.token) return { Authorization: `Bearer ${option.token}` };
    try {
      if (!process.browser && getEnv().side === "server" && this.#forwardsVisitor(option)) {
        const authorization = requestHeaders().get("authorization");
        if (authorization) return { Authorization: authorization };
        const session = readSessionToken(requestCookieJar());
        if (session.token) return { Authorization: `Bearer ${session.token}` };
        if (session.duplicate) return {};
      }
    } catch {
      // Tests and standalone clients can run without Akan public env. Fall back to instance JWT.
    }
    return this.client.jwt && this.#ownOrigin(option) ? { Authorization: `Bearer ${this.client.jwt}` } : {};
  }
}
