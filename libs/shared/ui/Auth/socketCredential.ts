import { fetch } from "@libs/shared/client";
import { Logger } from "akanjs/common";
import type { AuthScope } from "./tokenRefresh.type";

type SessionRefresh = () => Promise<void> | void;

export class SocketCredential {
  static readonly #scopes = ["user", "admin"] as const;
  static readonly #refreshes = new Map<AuthScope, SessionRefresh>();
  static #configured = false;

  static mount(scope: AuthScope, refresh: SessionRefresh) {
    SocketCredential.#refreshes.set(scope, refresh);
    if (!SocketCredential.#configured) {
      SocketCredential.#configured = true;
      fetch.ws.configure({ onCredentialExpired: async () => await SocketCredential.#renew() });
    }
    return () => {
      if (SocketCredential.#refreshes.get(scope) === refresh) SocketCredential.#refreshes.delete(scope);
    };
  }

  //? One after the other: an expired token carries no identity, so the second refresh carries the first one's token.
  static async #renew() {
    for (const scope of SocketCredential.#scopes) {
      const refresh = SocketCredential.#refreshes.get(scope);
      if (!refresh) continue;
      try {
        await refresh();
      } catch (error) {
        Logger.warn(`Socket renewal of the ${scope} session failed: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
}
