import { urlOf } from "@libs/util/common";

export class RemoteLink {
  static of(href: string | null | undefined, serverUrl: string): string | null {
    const link = urlOf(href ?? "");
    if (link?.protocol !== "https:" || link.username || link.password) return null;
    return link.origin === urlOf(serverUrl)?.origin ? link.href : null;
  }

  static hostOf(url: string): string {
    return urlOf(url)?.host ?? url;
  }
}
