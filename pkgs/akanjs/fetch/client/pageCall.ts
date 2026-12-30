import type { EnclosedCalls } from "./enclosedCalls";

//* What only a page of another origin than its server needs is loaded late: a page that a server renders is of its own.
export class PageCall {
  static #enclosed: Promise<typeof EnclosedCalls | null> | null = null;

  static async send(url: string, init: RequestInit, base: string): Promise<Response> {
    //? It may be a closing page's last call, and `keepBody` counts its body alone toward the 64 KB a browser carries.
    if (init.keepalive || !PageCall.#isElsewhere(base)) return await fetch(url, init);
    PageCall.#enclosed ??= import("./enclosedCalls").then(
      (loaded) => loaded.EnclosedCalls,
      () => (PageCall.#enclosed = null),
    );
    const enclosed = await PageCall.#enclosed;
    return await (enclosed ? enclosed.send(url, init, base) : fetch(url, init));
  }

  static #isElsewhere(base: string): boolean {
    try {
      const { href, origin } = location;
      //? An opaque origin, as of a sandboxed frame, is `null`, which no server lets in.
      return typeof window !== "undefined" && origin !== "null" && new URL(base, href).origin !== origin;
    } catch {
      return false;
    }
  }
}
