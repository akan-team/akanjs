export class RemoteLink {
  static of(href: string | null | undefined, serverUrl: string): string | null {
    const link = RemoteLink.#parse(href ?? "");
    if (link?.protocol !== "https:" || link.username || link.password) return null;
    return link.origin === RemoteLink.#parse(serverUrl)?.origin ? link.href : null;
  }

  static hostOf(url: string): string {
    return RemoteLink.#parse(url)?.host ?? url;
  }

  //? By hand: `URL.parse` needs Safari 18 and Chrome 126.
  static #parse(url: string): URL | null {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  }
}
