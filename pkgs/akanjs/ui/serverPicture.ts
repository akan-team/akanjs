import { getEnv } from "akanjs/base";
import { StoredFileUrl } from "akanjs/common";
import { serverBase } from "../client/resolveServerUrl";
import { ImagePatterns } from "../common/imagePatterns";
import { isDrawnAsItIs } from "./optimizedImage";

export interface SmallerPicture {
  src: string;
  server: string;
  /** Whose pictures the server took or refused: one host, or its own stored files. */
  from: string;
}

/** The pictures an app's server makes smaller for a page it did not send, such as the one inside a phone app. */
export class ServerPicture {
  //? A server older than the app, or one that sends no web pages, makes none. One refusal may be of one odd file.
  static readonly #patience = 3;
  static readonly #refusals = new Map<string, number>();

  /** `null` for a picture drawn as it is: one of the bundle itself, a host the app's config does not list, a refused one. */
  static of(address: string): SmallerPicture | null {
    //? Security: a query may be a signature or a token, whose picture the server would go on serving without it.
    if (getEnv().renderMode !== "csr" || address.includes("?") || isDrawnAsItIs(address)) return null;
    const stored = StoredFileUrl.pathOf(address);
    const host = stored ? "" : ServerPicture.#listedHostOf(address);
    if (host === null) return null;
    const server = serverBase();
    const from = `${server} ${host}`;
    if ((ServerPicture.#refusals.get(from) ?? 0) >= ServerPicture.#patience) return null;
    return { src: stored ?? address, server, from };
  }

  static took({ from }: SmallerPicture) {
    ServerPicture.#refusals.delete(from);
  }

  /** Told once the original came: offline, or for a picture that is gone, neither does, and that is no refusal. */
  static refused({ from }: SmallerPicture) {
    ServerPicture.#refusals.set(from, (ServerPicture.#refusals.get(from) ?? 0) + 1);
  }

  static #listedHostOf(address: string): string | null {
    if (!/^https?:\/\//i.test(address)) return null;
    const listed = (typeof process === "undefined" ? undefined : process.env.AKAN_PUBLIC_IMAGE_SOURCES) || "[]";
    const url = ServerPicture.#urlOf(address);
    return url && ImagePatterns.takes(JSON.parse(listed), url) ? url.host : null;
  }

  static #urlOf(address: string): URL | null {
    //? Safari has `URL.canParse` from 17 on.
    try {
      return new URL(address);
    } catch {
      return null;
    }
  }
}
