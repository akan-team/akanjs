const ARTWORK_PIXELS = 512;

/** The page's `MediaMetadata`; a change of a field the page made later counts, as in a browser. */
export class PageMetadata implements MediaMetadata {
  #title: string;
  #artist: string;
  #album: string;
  #artwork: readonly MediaImage[] = [];
  onChange: (() => void) | null = null;

  constructor(init: MediaMetadataInit = {}) {
    this.#title = String(init.title ?? "");
    this.#artist = String(init.artist ?? "");
    this.#album = String(init.album ?? "");
    this.artwork = init.artwork ?? [];
  }

  get title() {
    return this.#title;
  }
  set title(title: string) {
    this.#title = String(title);
    this.onChange?.();
  }

  get artist() {
    return this.#artist;
  }
  set artist(artist: string) {
    this.#artist = String(artist);
    this.onChange?.();
  }

  get album() {
    return this.#album;
  }
  set album(album: string) {
    this.#album = String(album);
    this.onChange?.();
  }

  get artwork() {
    return this.#artwork;
  }
  set artwork(artwork: readonly MediaImage[]) {
    this.#artwork = Object.freeze(
      [...artwork].map(({ src, sizes = "", type = "" }) =>
        Object.freeze({ src: new URL(src, document.baseURI).href, sizes: String(sizes), type: String(type) }),
      ),
    );
    this.onChange?.();
  }
}

/** The cover closest above what the controls draw, else the largest; one without `sizes` counts as the largest. */
export function pickArtwork(artwork: readonly MediaImage[]): string | undefined {
  const byWidth = artwork
    .map(({ src, sizes }) => {
      const widths = [...(sizes ?? "").matchAll(/(\d+)x\d+/gi)].map((size) => Number(size[1]));
      return { src, width: widths.length ? Math.max(...widths) : Number.POSITIVE_INFINITY };
    })
    .sort((a, b) => a.width - b.width);
  return (byWidth.find(({ width }) => width >= ARTWORK_PIXELS) ?? byWidth.at(-1))?.src;
}

/**
 * What the shell gets for a cover. Another server's address goes as it is: the shell loads it, and that server may send
 * no CORS headers. The app's own files, a blob: and a data: answer in this page only, so they are drawn and sent along.
 */
export async function artworkForShell(src: string): Promise<string> {
  const { protocol, origin } = new URL(src);
  if (/^https?:$/.test(protocol) && origin !== location.origin) return src;
  const image = new Image();
  image.src = src;
  await image.decode();
  const width = image.naturalWidth || ARTWORK_PIXELS;
  const height = image.naturalHeight || ARTWORK_PIXELS;
  const scale = Math.min(1, ARTWORK_PIXELS / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/webp", 0.9);
}
