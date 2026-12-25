type WebLinkReader = (href: string) => string;

//? A native shell serves its pages from app://localhost; only the app knows the address a browser opens for one.
export class WebLink {
  static #read: WebLinkReader | null = null;

  static use(read: WebLinkReader) {
    WebLink.#read = read;
  }

  static of(href: string) {
    return WebLink.#read?.(href) ?? href;
  }
}
