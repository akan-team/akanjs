export interface ImageAddressPattern {
  protocol?: string;
  hostname?: string;
  port?: string;
  pathname?: string;
  search?: string;
}

/** The addresses `images.remotePatterns` and `images.localPatterns` name: `*` within one segment, `**` across them. */
export class ImagePatterns {
  static takes(patterns: readonly ImageAddressPattern[], url: URL): boolean {
    return patterns.some(
      ({ protocol, port, hostname, pathname, search }) =>
        (!protocol || `${protocol}:` === url.protocol) &&
        (port === undefined || port === url.port) &&
        (!hostname || ImagePatterns.matches(hostname, url.hostname)) &&
        (!pathname || ImagePatterns.matches(pathname, url.pathname)) &&
        (search === undefined || search === url.search),
    );
  }

  static matches(pattern: string, value: string): boolean {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "__AKAN_DOUBLE_STAR__")
      .replace(/\*/g, "[^/]*")
      .replace(/__AKAN_DOUBLE_STAR__/g, ".*");
    return new RegExp(`^${escaped}$`).test(value);
  }
}
