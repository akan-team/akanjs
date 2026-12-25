import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import { Logger, StoredFileUrl, TrustedProxy } from "akanjs/common";
import { timerMs } from "../../common/timerMs";
import { assetHeaders } from "../assetHeaders";
import { matchesIfNoneMatch } from "../contentEncoding";
import {
  type AkanImageConfig,
  type AkanImageFormat,
  type AkanImagePattern,
  getAkanImageWidths,
  mergeAkanImageConfig,
  type ResolvedAkanImageConfig,
} from "../imageConfig";
import { type PinnedFetchTarget, PinnedTarget, type ResolvedAddress } from "../pinnedTarget";
import { Semaphore } from "../semaphore";
import { resolveStaticPath } from "../staticPath";
import { isAnimatedImage } from "./animatedImage";
import { FileMemo } from "./fileMemo";
import { ImageDiskCache } from "./imageDiskCache";
import { ImageOptimizerError } from "./imageOptimizerError";
import { StoredFiles } from "./storedFiles";

export interface ImageOptimizerOptions {
  publicDir: string;
  cacheDir: string;
  prodMode: boolean;
  config?: Partial<AkanImageConfig>;
  resolveHost?: (hostname: string) => Promise<{ address: string }[]>;
  storedFiles?: StoredFiles | null;
}

interface ParsedImageRequest {
  href: string;
  width: number;
  quality: number;
  outputType: AkanImageFormat | "";
  isRemote: boolean;
}

interface ImageFacts {
  contentType: string;
  animated: boolean;
  upstreamTag: string;
}

interface ImageSource extends ImageFacts {
  cacheControl?: string | null;
  read: () => Promise<Buffer>;
}

interface OptimizedImage {
  buffer: Buffer;
  contentType: string;
  etag: string;
  maxAge: number;
  cacheFile: string | null;
}

interface RemoteCachePointer {
  file: string;
  contentType: string;
  maxAge: number;
  expireAt: number;
}

export class ImageOptimizer {
  static readonly #optimizerPath = "/_akan/image";
  //? In every entry's file name: an akanjs that wrote the bare bytes may share the folder and must not read these.
  static readonly #entryFormat = "v2";
  static readonly #svg = "image/svg+xml";
  static readonly #jpeg = "image/jpeg";
  static readonly #png = "image/png";
  static readonly #webp = "image/webp";
  static readonly #gif = "image/gif";
  static readonly #avif = "image/avif";
  static readonly #heic = "image/heic";
  static readonly #bypassTypes = new Set(["image/x-icon", "image/x-icns", "image/bmp", "image/jxl", "image/heic"]);
  static readonly #encodableTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  //? Security: the sandbox keeps an SVG opened at its own URL from running script; an <img> shows it unchanged.
  static readonly #contentSecurityPolicy = "script-src 'none'; frame-src 'none'; sandbox;";

  #publicDir: string;
  readonly #cache: ImageDiskCache;
  readonly #localFacts = new FileMemo<ImageFacts>();
  #prodMode: boolean;
  #config: ResolvedAkanImageConfig;
  #semaphore: Semaphore;
  readonly #resolveHost: (hostname: string) => Promise<{ address: string }[]>;
  readonly #encodeSlots: number;
  #encoding = 0;
  readonly #storedFiles: StoredFiles | null;
  readonly #inflight = new Map<string, Promise<OptimizedImage>>();
  #logger = new Logger("ImageOptimizer");

  constructor({ publicDir, cacheDir, prodMode, config, resolveHost, storedFiles = null }: ImageOptimizerOptions) {
    this.#publicDir = publicDir;
    this.#storedFiles = storedFiles;
    this.#prodMode = prodMode;
    const merged = mergeAkanImageConfig(config);
    const formats = merged.formats.filter((format) => ImageOptimizer.#isCodecAvailable(format));
    if (formats.length !== merged.formats.length) {
      const dropped = merged.formats.filter((format) => !formats.includes(format));
      this.#logger.warn(`${dropped.join(", ")} needs an OS codec this platform does not have; serving webp instead`);
    }
    this.#config = { ...merged, formats: formats.length ? formats : ["image/webp"] };
    this.#cache = new ImageDiskCache(cacheDir, this.#config.maxCacheBytes);
    const concurrency = ImageOptimizer.#resolveConcurrency(this.#config.maxConcurrency);
    this.#semaphore = new Semaphore(concurrency);
    this.#encodeSlots = this.#config.maxQueue > 0 ? concurrency + this.#config.maxQueue : Number.POSITIVE_INFINITY;
    this.#resolveHost =
      resolveHost ??
      (async (hostname) =>
        await Promise.race([
          lookup(hostname, { all: true }),
          new Promise<never>((_resolve, reject) =>
            setTimeout(
              () => reject(new ImageOptimizerError(502, "DNS lookup timed out")),
              timerMs(this.#config.fetchTimeoutMs),
            ).unref(),
          ),
        ]));
  }

  // Bun.Image shares the off-thread pool with fs and hashing, sized by visible CPUs (1 under a cpu limit): take half.
  static #resolveConcurrency(configured: number): number {
    return configured > 0 ? configured : Math.max(1, Math.floor(navigator.hardwareConcurrency / 2));
  }

  // AVIF/HEIC/TIFF need the OS codec of the `system` backend (macOS, Windows); Linux's `bun` backend throws on them.
  static #isCodecAvailable(contentType: string): boolean {
    if (contentType !== ImageOptimizer.#avif && contentType !== ImageOptimizer.#heic && contentType !== "image/tiff")
      return true;
    return Bun.Image.backend === "system";
  }

  async handle(req: Request): Promise<Response> {
    const parsed = this.#parseRequest(req);
    if ("error" in parsed) return ImageOptimizer.#errorResponse(parsed.error, 400);

    try {
      const stored = await this.#readStoredImage(req, parsed);
      if (stored instanceof Response) return stored;
      return this.#imageResponse(req, parsed.href, await this.#loadOptimizedImage(parsed, stored));
    } catch (error) {
      const message = error instanceof ImageOptimizerError ? error.message : "Unable to optimize image";
      const status = error instanceof ImageOptimizerError ? error.statusCode : 500;
      return ImageOptimizer.#errorResponse(message, status);
    }
  }

  static #headers(contentType: string, cacheControl?: string): Headers {
    const headers = assetHeaders({ contentType, cacheControl });
    headers.set("Content-Security-Policy", ImageOptimizer.#contentSecurityPolicy);
    return headers;
  }

  static #errorResponse(message: string, status: number): Response {
    const headers = ImageOptimizer.#headers("text/plain; charset=utf-8");
    if (status === 503) headers.set("Retry-After", "1");
    return new Response(message, { status, headers });
  }

  // A cold srcSet requests one width several times before its cache file exists: identical requests join one run.
  async #loadOptimizedImage(parsed: ParsedImageRequest, stored: ImageSource | null): Promise<OptimizedImage> {
    const key = `${parsed.href}|${parsed.width}|${parsed.quality}|${parsed.outputType}|${stored?.upstreamTag ?? ""}`;
    const joined = this.#inflight.get(key);
    if (joined) return await joined;

    const pending = this.#optimizeRequest(parsed, stored);
    this.#inflight.set(key, pending);
    try {
      return await pending;
    } finally {
      this.#inflight.delete(key);
    }
  }

  async #optimizeRequest(parsed: ParsedImageRequest, stored: ImageSource | null): Promise<OptimizedImage> {
    const usePointer = parsed.isRemote && this.#prodMode;
    if (usePointer) {
      const fresh = await this.#readRemotePointer(parsed);
      if (fresh) return fresh;
    }
    const source =
      stored ?? (parsed.isRemote ? await this.#fetchRemoteImage(parsed.href) : await this.#readLocalImage(parsed.href));
    const optimized = await this.#getOptimizedImage(source, parsed);
    if (usePointer) await this.#writeRemotePointer(parsed, optimized);
    return optimized;
  }

  // Keyed by the request alone (the bytes are keyed by the source etag, which costs a re-download), so a warm remote
  // image skips the origin until its TTL. Dev skips it so an upstream edit shows up immediately.
  async #readRemotePointer(parsed: ParsedImageRequest): Promise<OptimizedImage | null> {
    let pointer: RemoteCachePointer;
    try {
      pointer = (await Bun.file(this.#getPointerPath(parsed)).json()) as RemoteCachePointer;
    } catch {
      return null;
    }
    if (!pointer.file || pointer.expireAt <= Date.now()) return null;
    const file = this.#cache.pathOf(pointer.file);
    const cached = await this.#cache.read(file);
    if (!cached) return null;
    return { ...cached, contentType: pointer.contentType, maxAge: pointer.maxAge, cacheFile: file };
  }

  async #writeRemotePointer(parsed: ParsedImageRequest, optimized: OptimizedImage) {
    if (!optimized.cacheFile) return;
    const pointer: RemoteCachePointer = {
      file: path.basename(optimized.cacheFile),
      contentType: optimized.contentType,
      maxAge: optimized.maxAge,
      expireAt: Date.now() + optimized.maxAge * 1000,
    };
    await this.#cache.writeText(this.#getPointerPath(parsed), JSON.stringify(pointer));
  }

  #getPointerPath(parsed: ParsedImageRequest) {
    const key = ImageOptimizer.#getCacheKey({
      href: parsed.href,
      width: parsed.width,
      quality: parsed.quality,
      outputType: parsed.outputType,
    });
    return this.#cache.pathOf(`${key}.remote.json`);
  }

  #parseRequest(req: Request): ParsedImageRequest | { error: string } {
    const reqUrl = new URL(req.url);
    const asked = reqUrl.searchParams.get("url");
    const url = asked && (StoredFileUrl.pathOf(asked) ?? asked);
    const widthParam = reqUrl.searchParams.get("w");
    const qualityParam = reqUrl.searchParams.get("q");

    if (!url) return { error: '"url" parameter is required' };
    if (url.length > 3072) return { error: '"url" parameter is too long' };
    if (url.startsWith("//")) return { error: '"url" parameter cannot be a protocol-relative URL' };

    let href: string;
    let isRemote = false;
    if (url.startsWith("/")) {
      href = ImageOptimizer.#localHref(this.#config.localPatterns, url);
      const pathname = ImageOptimizer.#safeDecodePathname(url);
      if (!pathname) return { error: '"url" parameter is invalid' };
      if (pathname === ImageOptimizer.#optimizerPath || pathname.startsWith(`${ImageOptimizer.#optimizerPath}/`)) {
        return { error: '"url" parameter cannot be recursive' };
      }
      if (!ImageOptimizer.#hasLocalMatch(this.#config.localPatterns, url)) {
        return { error: '"url" parameter is not allowed' };
      }
    } else {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return { error: '"url" parameter is invalid' };
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { error: '"url" parameter is invalid' };
      if (!ImageOptimizer.#hasRemoteMatch(this.#config.remotePatterns, parsed)) {
        return { error: '"url" parameter is not allowed' };
      }
      href = parsed.toString();
      isRemote = true;
    }

    if (!widthParam || !/^[0-9]+$/.test(widthParam)) {
      return { error: '"w" parameter (width) must be an integer greater than 0' };
    }
    const width = Number.parseInt(widthParam, 10);
    if (!getAkanImageWidths(this.#config).includes(width)) {
      return { error: `"w" parameter (width) of ${width} is not allowed` };
    }

    if (!qualityParam || !/^[0-9]+$/.test(qualityParam)) {
      return { error: '"q" parameter (quality) must be an integer between 1 and 100' };
    }
    const quality = Number.parseInt(qualityParam, 10);
    if (quality < 1 || quality > 100) return { error: '"q" parameter (quality) must be an integer between 1 and 100' };
    if (!this.#config.qualities.includes(quality)) {
      return { error: `"q" parameter (quality) of ${quality} is not allowed` };
    }

    const accept = req.headers.get("accept") ?? "";
    return {
      href,
      width,
      quality,
      outputType: this.#config.formats.find((format) => accept.includes(format)) ?? "",
      isRemote,
    };
  }

  //? Asked on every request, ahead of the cache: a file removed or closed off since is not served from it. What the
  //? route does not answer everybody, or is too large to work on, the browser asks for itself, with its own login.
  async #readStoredImage(req: Request, { href, isRemote }: ParsedImageRequest): Promise<ImageSource | Response | null> {
    const { pathname } = new URL(href, "http://local.akan");
    if (!this.#storedFiles || isRemote || !StoredFiles.holds(pathname)) return null;
    const answer = await this.#storedFiles.read(pathname, req);
    if (answer?.status === 404) throw new ImageOptimizerError(404, "Image not found");
    const buffer = answer && (await ImageOptimizer.#bufferWithin(answer, this.#config.maxRemoteBytes));
    if (!buffer)
      return new Response(null, { status: 307, headers: { location: pathname, "cache-control": "no-store" } });
    return {
      ...ImageOptimizer.#factsOf(buffer, Bun.file(pathname).type, ImageOptimizer.#hashBuffer(buffer)),
      read: async () => buffer,
    };
  }

  async #readLocalImage(href: string): Promise<ImageSource> {
    const url = new URL(href, "http://local.akan");
    const filePath = resolveStaticPath(this.#publicDir, url.pathname);
    if (!filePath) throw new ImageOptimizerError(400, '"url" parameter is not allowed');
    const file = Bun.file(filePath);
    if (!(await file.exists())) throw new ImageOptimizerError(404, "Image not found");
    let bytes: Promise<Buffer> | null = null;
    const read = () => (bytes ??= file.arrayBuffer().then((data) => Buffer.from(data)));
    // By content, not mtime: a rebuilt image ships the same file under a new mtime.
    const facts = await this.#localFacts.of(filePath, async () => {
      const buffer = await read();
      return ImageOptimizer.#factsOf(
        buffer,
        file.type || "application/octet-stream",
        ImageOptimizer.#hashBuffer(buffer),
      );
    });
    return { ...facts, read };
  }

  static #factsOf(buffer: Buffer, declaredType: string, upstreamTag: string): ImageFacts {
    const contentType = ImageOptimizer.#detectContentType(buffer) || declaredType;
    return { contentType, animated: isAnimatedImage(buffer, contentType), upstreamTag };
  }

  async #fetchRemoteImage(href: string): Promise<ImageSource> {
    let current = new URL(href);
    for (let redirect = 0; redirect <= this.#config.maximumRedirects; redirect += 1) {
      if (!ImageOptimizer.#hasRemoteMatch(this.#config.remotePatterns, current)) {
        throw new ImageOptimizerError(400, '"url" parameter is not allowed');
      }
      const targets = PinnedTarget.perFamily(current, await this.#publicAddressesOf(current));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timerMs(this.#config.fetchTimeoutMs));
      try {
        const res = await ImageOptimizer.#fetchFrom(targets, controller.signal);
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location) throw new ImageOptimizerError(502, "Remote image redirect is missing location");
          current = new URL(location, current);
          continue;
        }
        if (!res.ok) throw new ImageOptimizerError(502, "Remote image request failed");
        const buffer = await ImageOptimizer.#readResponseBuffer(res, this.#config.maxRemoteBytes);
        const declaredType = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
        const upstreamTag = res.headers.get("etag") ?? ImageOptimizer.#hashBuffer(buffer);
        return {
          ...ImageOptimizer.#factsOf(buffer, declaredType, upstreamTag),
          cacheControl: res.headers.get("cache-control"),
          read: async () => buffer,
        };
      } finally {
        clearTimeout(timeout);
      }
    }
    throw new ImageOptimizerError(400, "Remote image exceeded maximum redirects");
  }

  static async #fetchFrom([target, ...others]: PinnedFetchTarget[], signal: AbortSignal): Promise<Response> {
    if (!target) throw new ImageOptimizerError(502, "Remote image request failed");
    try {
      return await fetch(target.url, {
        redirect: "manual",
        signal,
        headers: { accept: "image/*", ...target.headers },
        ...(target.tls ? { tls: target.tls } : {}),
      });
    } catch (error) {
      if (!others.length || signal.aborted) throw error;
      return await ImageOptimizer.#fetchFrom(others, signal);
    }
  }

  //? Security: a pattern judges the name, not its addresses.
  async #publicAddressesOf(url: URL): Promise<ResolvedAddress[]> {
    if (this.#config.dangerouslyAllowLocalIP) return [];
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const isLiteral = !!isIP(host);
    let addresses: ResolvedAddress[];
    if (isLiteral) addresses = [{ address: host }];
    else {
      try {
        addresses = await this.#resolveHost(host);
      } catch {
        throw new ImageOptimizerError(502, "Remote image request failed");
      }
    }
    if (!addresses.length || addresses.some(({ address }) => TrustedProxy.isPrivateAddress(address)))
      throw new ImageOptimizerError(
        400,
        '"url" parameter names a private or loopback address, which images.dangerouslyAllowLocalIP allows',
      );
    return isLiteral ? [] : addresses;
  }

  async #getOptimizedImage(source: ImageSource, params: ParsedImageRequest): Promise<OptimizedImage> {
    const { contentType: inputType } = source;
    if (!inputType.startsWith("image/") || inputType.includes(",")) {
      throw new ImageOptimizerError(400, "The requested resource is not a valid image");
    }
    if (inputType === ImageOptimizer.#svg && !this.#config.dangerouslyAllowSVG) {
      throw new ImageOptimizerError(400, '"url" parameter is valid but image type is not allowed');
    }

    const maxAge = Math.max(this.#config.minimumCacheTTL, ImageOptimizer.#getMaxAge(source.cacheControl));
    const shouldBypass =
      inputType === ImageOptimizer.#svg ||
      ImageOptimizer.#bypassTypes.has(inputType) ||
      !ImageOptimizer.#isCodecAvailable(inputType) ||
      source.animated;
    const outputType =
      shouldBypass || !params.outputType || inputType === ImageOptimizer.#webp || inputType === ImageOptimizer.#avif
        ? inputType
        : params.outputType;
    const shouldEncode = !shouldBypass && ImageOptimizer.#encodableTypes.has(outputType);
    const cachePath = this.#getCachePath({
      href: params.href,
      width: params.width,
      quality: params.quality,
      outputType,
      upstreamTag: source.upstreamTag,
    });
    const cached = await this.#cache.read(cachePath);
    if (cached) return { ...cached, contentType: outputType, maxAge, cacheFile: cachePath };

    const original = await source.read();
    let buffer = original;
    let contentType = inputType;
    let cacheable = true;
    if (shouldEncode) {
      if (this.#encoding >= this.#encodeSlots) throw new ImageOptimizerError(503, "Image optimizer is busy");
      this.#encoding += 1;
      try {
        buffer = await this.#semaphore.run(() =>
          ImageOptimizer.#optimize(original, {
            width: params.width,
            quality: params.quality,
            contentType: outputType,
            maxPixels: this.#config.maxInputPixels,
          }),
        );
        contentType = outputType;
      } catch {
        buffer = original;
        contentType = inputType;
        cacheable = false;
      } finally {
        this.#encoding -= 1;
      }
    }

    if (cacheable) await this.#cache.write(cachePath, buffer);
    return {
      buffer,
      contentType,
      etag: ImageOptimizer.#hashBuffer(buffer),
      maxAge,
      cacheFile: cacheable ? cachePath : null,
    };
  }

  #getCachePath(input: Record<string, string | number>) {
    const contentType = String(input.outputType);
    return this.#cache.pathOf(
      `${ImageOptimizer.#getCacheKey(input)}.${ImageOptimizer.#entryFormat}.${ImageOptimizer.#getExtension(contentType)}`,
    );
  }

  #imageResponse(req: Request, href: string, image: OptimizedImage) {
    const headers = ImageOptimizer.#headers(
      image.contentType,
      this.#prodMode ? `public, max-age=${image.maxAge}, must-revalidate` : "public, max-age=0, must-revalidate",
    );
    headers.set("Content-Disposition", `attachment; filename="${ImageOptimizer.#fileName(href, image.contentType)}"`);
    headers.set("ETag", image.etag);
    headers.set("Vary", "Accept");
    if (matchesIfNoneMatch(req.headers.get("if-none-match"), image.etag))
      return new Response(null, { status: 304, headers });
    return new Response(ImageOptimizer.#toArrayBuffer(image.buffer), { headers });
  }

  static async #optimize(
    buffer: Buffer,
    options: { width: number; quality: number; contentType: string; maxPixels: number },
  ): Promise<Buffer> {
    const image = new Bun.Image(buffer, { maxPixels: options.maxPixels }).resize(options.width, undefined, {
      withoutEnlargement: true,
    });

    if (options.contentType === ImageOptimizer.#avif) return await image.avif({ quality: options.quality }).toBuffer();
    if (options.contentType === ImageOptimizer.#webp) return await image.webp({ quality: options.quality }).toBuffer();
    // Bun's PNG encoder takes no quality — it is lossless unless you opt into palette quantization.
    if (options.contentType === ImageOptimizer.#png) return await image.png().toBuffer();
    return await image.jpeg({ quality: options.quality }).toBuffer();
  }

  static #hasRemoteMatch(patterns: AkanImagePattern[], url: URL): boolean {
    return patterns.some((pattern) => {
      if (pattern.protocol && `${pattern.protocol}:` !== url.protocol) return false;
      if (pattern.port !== undefined && pattern.port !== url.port) return false;
      if (pattern.hostname && !ImageOptimizer.#globMatch(pattern.hostname, url.hostname)) return false;
      if (pattern.pathname && !ImageOptimizer.#globMatch(pattern.pathname, url.pathname)) return false;
      if (pattern.search !== undefined && pattern.search !== url.search) return false;
      return true;
    });
  }

  //? The file is read by its path alone, so a query is part of the cache key only where a pattern names it.
  static #localHref(patterns: Pick<AkanImagePattern, "pathname" | "search">[], href: string): string {
    const url = new URL(href, "http://local.akan");
    const namesQuery = patterns.some(
      (pattern) =>
        pattern.search !== undefined &&
        pattern.search === url.search &&
        (!pattern.pathname || ImageOptimizer.#globMatch(pattern.pathname, url.pathname)),
    );
    return namesQuery ? `${url.pathname}${url.search}` : url.pathname;
  }

  static #hasLocalMatch(patterns: Pick<AkanImagePattern, "pathname" | "search">[], href: string): boolean {
    const url = new URL(href, "http://local.akan");
    return patterns.some((pattern) => {
      if (pattern.pathname && !ImageOptimizer.#globMatch(pattern.pathname, url.pathname)) return false;
      if (pattern.search !== undefined && pattern.search !== url.search) return false;
      return true;
    });
  }

  static #globMatch(pattern: string, value: string): boolean {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "__AKAN_DOUBLE_STAR__")
      .replace(/\*/g, "[^/]*")
      .replace(/__AKAN_DOUBLE_STAR__/g, ".*");
    return new RegExp(`^${escaped}$`).test(value);
  }

  static #fileName(href: string, contentType: string): string {
    const base = ImageOptimizer.#safeDecodePathname(href)?.split("/").pop() ?? "";
    const stem = base.replace(/\.[^.]*$/, "").replace(/[^\w.-]+/g, "_");
    return `${/[a-z0-9]/i.test(stem) ? stem : "image"}.${ImageOptimizer.#getExtension(contentType)}`;
  }

  static #safeDecodePathname(href: string): string | null {
    try {
      return decodeURIComponent(new URL(href, "http://local.akan").pathname);
    } catch {
      return null;
    }
  }

  static async #bufferWithin(res: Response, maxBytes: number): Promise<Buffer | null> {
    try {
      return await ImageOptimizer.#readResponseBuffer(res, maxBytes);
    } catch (error) {
      if (error instanceof ImageOptimizerError) return null;
      throw error;
    }
  }

  static async #readResponseBuffer(res: Response, maxBytes: number): Promise<Buffer> {
    const contentLength = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
    if (contentLength > maxBytes) throw new ImageOptimizerError(413, "Remote image is too large");
    const reader = res.body?.getReader();
    if (!reader) return Buffer.from(await res.arrayBuffer());
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new ImageOptimizerError(413, "Remote image is too large");
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  static #detectContentType(buffer: Buffer): string | null {
    if (buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ImageOptimizer.#jpeg;
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)
      return ImageOptimizer.#png;
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return ImageOptimizer.#gif;
    if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP")
      return ImageOptimizer.#webp;
    if (buffer.toString("ascii", 4, 12).includes("ftypavif")) return ImageOptimizer.#avif;
    const prefix = buffer.toString("utf8", 0, Math.min(buffer.length, 256)).trimStart().toLowerCase();
    if (prefix.startsWith("<svg") || prefix.startsWith("<?xml")) return ImageOptimizer.#svg;
    return null;
  }

  static #getMaxAge(cacheControl: string | null | undefined): number {
    const match = cacheControl?.match(/\b(?:s-maxage|max-age)=(\d+)/i);
    return match ? Number.parseInt(match[1], 10) : 0;
  }

  static #getCacheKey(input: Record<string, string | number>) {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex");
  }

  static #hashBuffer(buffer: Buffer) {
    return `"${createHash("sha256").update(buffer).digest("base64url")}"`;
  }

  static #toArrayBuffer(buffer: Buffer): ArrayBuffer {
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  }

  static #getExtension(contentType: string) {
    switch (contentType) {
      case ImageOptimizer.#avif:
        return "avif";
      case ImageOptimizer.#webp:
        return "webp";
      case ImageOptimizer.#png:
        return "png";
      case ImageOptimizer.#gif:
        return "gif";
      case ImageOptimizer.#svg:
        return "svg";
      case ImageOptimizer.#heic:
        return "heic";
      case "image/x-icon":
        return "ico";
      case "image/x-icns":
        return "icns";
      case "image/bmp":
        return "bmp";
      case "image/jxl":
        return "jxl";
      case "image/tiff":
        return "tiff";
    }
    return "jpg";
  }
}
