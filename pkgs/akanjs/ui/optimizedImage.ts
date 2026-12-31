import { getApiPrefix } from "akanjs/base";
import { StoredFileUrl } from "akanjs/common";

const DEFAULT_IMAGE_DEVICE_SIZES = [640, 750, 828, 1080, 1200, 1920, 2048, 3840];
const DEFAULT_IMAGE_SIZES = [32, 48, 64, 96, 128, 256, 384];
const DEFAULT_IMAGE_WIDTHS = [...new Set([...DEFAULT_IMAGE_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES])].sort(
  (a, b) => a - b,
);
const DEFAULT_IMAGE_QUALITY = 75;
const NARROWEST_VIEWPORT = 320;
//? A transparent pixel, so an image with no url fills its box without a request for an asset no app ships.
const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

//? Under `height: auto` a browser takes the box's shape from the picture once it has come, so a square one moves the page.
export const emptyImageOf = (width?: number | string, height?: number | string): string =>
  Number(width) > 0 && Number(height) > 0
    ? `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${Number(width)}" height="${Number(height)}"/>`)}`
    : EMPTY_IMAGE;

interface OptimizedImageOptions {
  src: string;
  /** What stands before `/_akan/image`, for a page that is not on the server. */
  server?: string;
  width?: number | string;
  height?: number | string;
  sizes?: string;
  quality?: number;
  unoptimized?: boolean;
}

export function optimizedImageAttrs({
  src,
  server = "",
  width,
  height,
  sizes,
  quality,
  unoptimized,
}: OptimizedImageOptions): { src: string; srcSet?: string; sizes?: string } {
  if (unoptimized || isDrawnAsItIs(src)) return { src, sizes };

  const urlOf = imageUrlsOf(server, src, getImageQuality(quality));
  const numericWidth = pixelsOf(width);

  if (numericWidth > 0 && !sizes) {
    const oneX = pickNearestWidth(DEFAULT_IMAGE_WIDTHS, numericWidth);
    const twoX = pickNearestWidth(DEFAULT_IMAGE_WIDTHS, numericWidth * 2);
    if (numericWidth > NARROWEST_VIEWPORT)
      return {
        src: urlOf(oneX),
        srcSet: widthCandidates(
          urlOf,
          DEFAULT_IMAGE_DEVICE_SIZES.filter((w) => w <= twoX),
        ),
        sizes: phoneSizesOf(numericWidth, pixelsOf(height)),
      };
    const candidates = [...new Set([oneX, twoX])];
    return {
      src: urlOf(oneX),
      srcSet: candidates.map((w, index) => `${urlOf(w)} ${index + 1}x`).join(", "),
    };
  }

  const candidates = sizes ? DEFAULT_IMAGE_WIDTHS : DEFAULT_IMAGE_DEVICE_SIZES;
  const fallbackWidth = candidates[candidates.length - 1] ?? 384;
  return {
    src: urlOf(fallbackWidth),
    srcSet: widthCandidates(urlOf, candidates),
    sizes,
  };
}

function pixelsOf(length: number | string | undefined): number {
  const pixels = typeof length === "string" ? Number.parseInt(length, 10) : (length ?? 0);
  return Number.isFinite(pixels) ? pixels : 0;
}

//? A wide image under `object-cover` is drawn wider than its box and cut, here for a box 3/4 as tall as it is wide. A
//? 3x screen is told 3/4 of the width, since past two pixels a point the eye sees no more and the file only grows.
function phoneSizesOf(width: number, height: number): string {
  const share = Math.max(100, (75 * width) / (height || width));
  const least = (part: number) => `min(${Math.round(share * part)}vw, ${Math.round(width * part)}px)`;
  return `(min-resolution: 2.5dppx) ${least(0.75)}, ${least(1)}`;
}

/** The narrowest width the optimizer makes that is not under `needed`, or the widest one. */
export const imageWidthFor = (needed: number): number => pickNearestWidth(DEFAULT_IMAGE_WIDTHS, needed);

export const optimizedImageUrl = ({
  src,
  server,
  width,
  quality,
}: {
  src: string;
  server: string;
  width: number;
  quality?: number;
}): string => imageUrlsOf(server, src, getImageQuality(quality))(imageWidthFor(width));

type WidthUrl = (width: number) => string;

function widthCandidates(urlOf: WidthUrl, widths: number[]): string {
  return widths.map((w) => `${urlOf(w)} ${w}w`).join(", ");
}

const imageUrlsOf =
  (server: string, src: string, quality: number): WidthUrl =>
  (width) =>
    `${server}/_akan/image?${new URLSearchParams({ url: src, w: String(width), q: String(quality) })}`;

function pickNearestWidth(widths: number[], requested: number) {
  return widths.find((w) => w >= requested) ?? widths[widths.length - 1] ?? requested;
}

function getImageQuality(quality: unknown) {
  return typeof quality === "number" && Number.isFinite(quality) ? quality : DEFAULT_IMAGE_QUALITY;
}

export function isDrawnAsItIs(src: string): boolean {
  if (!src || src.startsWith("data:") || src.startsWith("blob:")) return true;
  //? The optimizer reads a stored file and no other endpoint, whose answer may be one person's.
  if (src.startsWith(`${getApiPrefix()}/`) && !StoredFileUrl.pathOf(src)) return true;
  const path = src.split("?", 1)[0]?.toLowerCase() ?? "";
  return path.endsWith(".svg");
}
