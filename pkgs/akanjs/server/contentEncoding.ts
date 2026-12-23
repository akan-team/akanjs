import { promisify } from "node:util";
import { brotliCompress, constants, createBrotliCompress, createGzip, gunzipSync, gzip } from "node:zlib";
import { JsonAnswer } from "../signal/jsonAnswer";
import { isDevBuild } from "./routing/devBuild";

const COMPRESSIBLE_TYPES = new Set([
  "application/javascript",
  "application/json",
  "application/manifest+json",
  "application/wasm",
  "image/svg+xml",
]);

// gzip stays as the fallback: browsers only advertise `br` on secure origins.
export const CONTENT_ENCODINGS = [
  { encoding: "br", ext: ".br" },
  { encoding: "gzip", ext: ".gz" },
] as const;

export type ContentEncoding = (typeof CONTENT_ENCODINGS)[number]["encoding"];

/** `q=0` is an explicit refusal, and a coding named outright overrides `*`. */
export const acceptedEncodings = (acceptEncoding: string): ContentEncoding[] => {
  const qByCoding = new Map<string, number>();
  for (const part of acceptEncoding.split(",")) {
    const [coding = "", ...params] = part.split(";");
    const q = params.map((param) => param.trim()).find((param) => param.toLowerCase().startsWith("q="));
    qByCoding.set(coding.trim().toLowerCase(), q === undefined ? 1 : Number.parseFloat(q.slice(2)));
  }
  return CONTENT_ENCODINGS.map(({ encoding }) => encoding).filter((encoding) => {
    const q = qByCoding.get(encoding) ?? qByCoding.get("*");
    return q !== undefined && !(q <= 0);
  });
};

// Without it a shared cache can hand a br body to a client that never asked for one, or a plain one to every client.
export const varyOnEncoding = (headers: Headers) => {
  if (!/(?:^|,)\s*accept-encoding\s*(?:,|$)/i.test(headers.get("vary") ?? ""))
    headers.append("Vary", "Accept-Encoding");
};

//? Weak comparison (RFC 9110 §13.1.2): a compressed answer weakens a strong validator, and the client sends that back.
export const matchesIfNoneMatch = (ifNoneMatch: string | null, etag: string): boolean => {
  if (!ifNoneMatch) return false;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  return ifNoneMatch.split(",").some((tag) => tag.trim() === "*" || opaque(tag) === opaque(etag));
};

export const isCompressibleContentType = (contentType: string): boolean => {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  // An event stream never ends, so a sidecar lookup or a buffering compressor would wait forever.
  if (type === "text/event-stream") return false;
  return type.startsWith("text/") || COMPRESSIBLE_TYPES.has(type);
};

// Not brotli's default 11: q11 spends tens of ms per response to save a few hundred bytes over q4.
const BROTLI_QUALITY = 4;
//? Paid once per stored page: on a 400 KB one q9 cuts ~11% off q4 for ~1.5 ms more; q10 cuts ~18% in ~60 ms.
const STORED_BROTLI_QUALITY = 9;
const GZIP_LEVEL = 6;
/** Under a KB the framing bytes and the call cost more than the repetition they remove. */
const MIN_COMPRESS_BYTES = 1024;
//? Compressing takes ~6 ms (br) and ~12 ms (gzip) per MiB of JSON on an M-series core, all of it added to the answer.
const MAX_COMPRESS_BYTES = 4 * 1024 * 1024;

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
// The async forms run on the zlib thread pool: the sync ones stalled every other request for the whole call.
const compressBody = (bytes: Uint8Array, encoding: ContentEncoding, brotliQuality = BROTLI_QUALITY) =>
  encoding === "br"
    ? brotliCompressAsync(bytes, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: brotliQuality,
          [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
        },
      })
    : gzipAsync(bytes, { level: GZIP_LEVEL });

//? A Range is Bun.serve's to answer: it sends a file body it gets untouched as a 206 of exactly those bytes.
const isWholeBody = (req: Request, response: Pick<Response, "status" | "headers">) =>
  !req.headers.has("range") &&
  !response.headers.has("content-range") &&
  response.status >= 200 &&
  response.status < 300 &&
  response.status !== 206;

const isCompressionOff = () => process.env.AKAN_HTTP_COMPRESS === "false" || process.env.AKAN_HTTP_COMPRESS === "0";

const isNegotiable = (req: Request, response: Pick<Response, "status" | "headers">): boolean =>
  !response.headers.has("content-encoding") &&
  isWholeBody(req, response) &&
  Number(response.headers.get("content-length")) <= MAX_COMPRESS_BYTES &&
  isCompressibleContentType(response.headers.get("content-type") ?? "") &&
  !isCompressionOff();

const preferredEncoding = (req: Request): ContentEncoding | null =>
  acceptedEncodings(req.headers.get("accept-encoding") ?? "")[0] ?? null;

const negotiateEncoding = (req: Request, response: Pick<Response, "status" | "headers">): ContentEncoding | null => {
  if (!isNegotiable(req, response)) return null;
  varyOnEncoding(response.headers);
  return preferredEncoding(req);
};

type HeldBody = { bytes: Uint8Array<ArrayBuffer> } | { stream: ReadableStream<Uint8Array>; byteLength: number };

const nextTurn = () => new Promise<null>((resolve) => setImmediate(() => resolve(null)));

//? Bun gives a handler-built body no length, so only a read that has to wait tells a stream from bytes in hand.
const holdAvailable = async (body: ReadableStream<Uint8Array>): Promise<HeldBody> => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  let pending: ReturnType<typeof reader.read> | null = null;
  for (;;) {
    const read = reader.read();
    const result = await Promise.race([read, nextTurn()]);
    if (!result) pending = read;
    else if (result.done) return { bytes: Buffer.concat(chunks) };
    else {
      chunks.push(result.value);
      byteLength += result.value.byteLength;
    }
    if (pending || byteLength > MAX_COMPRESS_BYTES) break;
  }
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
    pull: async (controller) => {
      const { value, done } = await (pending ?? reader.read());
      pending = null;
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { stream, byteLength };
};

const isWorthCompressing = (byteLength: number) => byteLength >= MIN_COMPRESS_BYTES && byteLength <= MAX_COMPRESS_BYTES;

// Compresses a body in hand whole, so it keeps a length; one still being written streams on from its first wait.
export const compressResponse = async (req: Request, response: Response): Promise<Response> => {
  if (!isNegotiable(req, response)) return response;
  varyOnEncoding(response.headers);
  const text = JsonAnswer.textOf(response);
  const length = text === undefined ? response.headers.get("content-length") : Buffer.byteLength(text);
  if (length !== null && !isWorthCompressing(Number(length))) return response;
  const encoding = preferredEncoding(req);
  if (!encoding || !response.body) return response;
  if (text !== undefined) return await compressWhole(Buffer.from(text), encoding, response);
  const held =
    length !== null ? { bytes: new Uint8Array(await response.arrayBuffer()) } : await holdAvailable(response.body);
  if ("stream" in held) {
    const resumed = new Response(held.stream, response);
    return held.byteLength > MAX_COMPRESS_BYTES ? resumed : compressStreamResponse(req, resumed);
  }
  //? A handler-built body carries no Content-Length, so the check above only sees a proxied one.
  if (!isWorthCompressing(held.bytes.byteLength)) return new Response(held.bytes, response);
  return await compressWhole(held.bytes, encoding, response);
};

const compressWhole = async (bytes: Uint8Array, encoding: ContentEncoding, response: Response): Promise<Response> => {
  const compressed = await compressBody(bytes, encoding);
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", encoding);
  headers.set("Content-Length", String(compressed.byteLength));
  return new Response(compressed, { status: response.status, statusText: response.statusText, headers });
};

//? A 256 KB window, not the default 4 MB: akanjs.com pages compress to the same bytes, and each open stream holds a
//? third less native memory until GC.
const STREAM_BROTLI_LGWIN = 18;
//? Past this the source waits for the compressor: a source faster than it would otherwise queue its whole body there.
const MAX_COMPRESS_BACKLOG = 1024 * 1024;
const STREAM_FLUSH = { br: constants.BROTLI_OPERATION_FLUSH, gzip: constants.Z_SYNC_FLUSH } as const;

//? One flush per burst, not per chunk: React writes a shell as many small chunks in one task, and each flush costs
//? framing bytes and ratio, while a burst still leaves as soon as it is written.
const createStreamCompressor = (encoding: ContentEncoding) => {
  const compressor =
    encoding === "br"
      ? createBrotliCompress({
          params: {
            [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
            [constants.BROTLI_PARAM_LGWIN]: STREAM_BROTLI_LGWIN,
          },
        })
      : createGzip({ level: GZIP_LEVEL });
  let pendingFlush: ReturnType<typeof setImmediate> | null = null;
  let isCancelled = false;
  const stop = () => {
    isCancelled = true;
    if (pendingFlush) clearImmediate(pendingFlush);
    compressor.destroy();
  };
  const drained = () =>
    new Promise<void>((resolve) => {
      const settle = () => {
        compressor.off("drain", settle).off("close", settle);
        resolve();
      };
      compressor.once("drain", settle).once("close", settle);
    });
  // `cancel` is in the Streams spec and Bun calls it on a client disconnect; TypeScript's DOM lib predates it.
  const transformer: Transformer<Uint8Array, Uint8Array> & { cancel: () => void } = {
    start: (controller) => {
      compressor.on("data", (chunk: Uint8Array) => {
        if (isCancelled) return;
        //? A disconnect while `flush` runs never reaches `cancel`: the readable closes under the compressor, and a
        //? throw from this listener is uncaught, which exits the replica.
        try {
          controller.enqueue(chunk);
        } catch {
          stop();
        }
      });
      compressor.on("error", (error) => {
        if (!isCancelled) controller.error(error);
      });
    },
    transform: (chunk) => {
      compressor.write(chunk);
      pendingFlush ??= setImmediate(() => {
        pendingFlush = null;
        compressor.flush(STREAM_FLUSH[encoding]);
      });
      if (compressor.writableLength > MAX_COMPRESS_BACKLOG) return drained();
    },
    flush: () =>
      new Promise<void>((resolve, reject) => {
        if (pendingFlush) clearImmediate(pendingFlush);
        compressor.once("end", resolve).once("close", resolve).once("error", reject).end();
      }),
    cancel: stop,
  };
  return new TransformStream<Uint8Array, Uint8Array>(transformer);
};

// For SSR HTML and RSC flight: compresses as the body streams, so the shell still reaches the browser before the render ends.
export const compressStreamResponse = (req: Request, response: Response): Response => {
  const encoding = negotiateEncoding(req, response);
  if (!encoding || !response.body) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", encoding);
  headers.delete("Content-Length");
  const etag = headers.get("etag");
  // The encoded bytes differ from the ones a strong validator names.
  if (etag && !etag.startsWith("W/")) headers.set("ETag", `W/${etag}`);
  return new Response(response.body.pipeThrough(createStreamCompressor(encoding)), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export interface EncodedBody {
  /** Null once encoded: the encodings say the same in about a quarter of the bytes. */
  raw: Uint8Array<ArrayBuffer> | null;
  encodings: Partial<Record<ContentEncoding, Uint8Array<ArrayBuffer>>>;
  /** Every form held, which is what keeping it costs. */
  byteLength: number;
}

const encodeStored = async (raw: Uint8Array<ArrayBuffer>): Promise<EncodedBody> => {
  if (isCompressionOff() || raw.byteLength < MIN_COMPRESS_BYTES || raw.byteLength > MAX_COMPRESS_BYTES)
    return { raw, encodings: {}, byteLength: raw.byteLength };
  const [br, gzipped] = await Promise.all([compressBody(raw, "br", STORED_BROTLI_QUALITY), compressBody(raw, "gzip")]);
  return { raw: null, encodings: { br, gzip: gzipped }, byteLength: br.byteLength + gzipped.byteLength };
};

//? One body at a time: a q9 encoder works in several MB, and 32 pages stored at once held 110 MB of them.
let encodingTurn: Promise<unknown> = Promise.resolve();

// For a body kept to answer many requests: each encoding is made once here, not once per response.
export const encodeBody = async (body: string | Uint8Array<ArrayBuffer>): Promise<EncodedBody> => {
  const raw = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const encoded = encodingTurn.then(() => encodeStored(raw));
  encodingTurn = encoded.catch(() => undefined);
  return await encoded;
};

const rawBytesOf = ({ raw, encodings }: EncodedBody): Uint8Array<ArrayBuffer> =>
  raw ?? (encodings.gzip ? new Uint8Array(gunzipSync(encodings.gzip)) : new Uint8Array());

export const encodedBodyResponse = (
  req: Request,
  body: EncodedBody,
  init: { status?: number; headers: Headers },
): Response => {
  const status = init.status ?? 200;
  const encoding = negotiateEncoding(req, { status, headers: init.headers });
  const encoded = encoding ? body.encodings[encoding] : undefined;
  if (!encoding || !encoded) return new Response(rawBytesOf(body), { status, headers: init.headers });
  const headers = new Headers(init.headers);
  headers.set("Content-Encoding", encoding);
  headers.set("Content-Length", String(encoded.byteLength));
  return new Response(encoded, { status, headers });
};

export interface EncodedSidecar {
  file: ReturnType<typeof Bun.file>;
  size: number;
  encoding: ContentEncoding;
}

const MEMO_LIMIT = 4096;
const sidecarSizes = new Map<string, number>();

const isProductionServer = () => !isDevBuild();

const probeSidecar = async (sidecarPath: string) => {
  const file = Bun.file(sidecarPath);
  return { file, size: (await file.exists()) ? file.size : 0 };
};

const memoizedSidecar = async (sidecarPath: string) => {
  const known = sidecarSizes.get(sidecarPath);
  if (known === 0) return null;
  if (known !== undefined) {
    const file = Bun.file(sidecarPath);
    //? A sidecar replaced or removed under a running server drops out of the memo, so a stale size never reaches Content-Length.
    if (file.size === known) return { file, size: known };
  }
  const probed = await probeSidecar(sidecarPath);
  if (sidecarSizes.size >= MEMO_LIMIT) sidecarSizes.clear();
  sidecarSizes.set(sidecarPath, probed.size);
  return probed.size ? probed : null;
};

export const resolveEncodedSidecar = async (
  req: Request,
  filePath: string,
  contentType: string,
): Promise<EncodedSidecar | null> => {
  if (!isCompressibleContentType(contentType)) return null;
  const accepted = acceptedEncodings(req.headers.get("accept-encoding") ?? "");
  const production = isProductionServer();
  for (const { encoding, ext } of CONTENT_ENCODINGS) {
    if (!accepted.includes(encoding)) continue;
    const sidecarPath = `${filePath}${ext}`;
    const found = production ? await memoizedSidecar(sidecarPath) : await probeSidecar(sidecarPath);
    if (found?.size) return { file: found.file, size: found.size, encoding };
  }
  return null;
};

// A precompressed `.br`/`.gz` sibling when the client takes one, else the file itself.
export const encodedFileResponse = async (
  req: Request,
  filePath: string,
  contentType: string,
  headers: Headers,
): Promise<Response> => {
  if (isCompressibleContentType(contentType)) varyOnEncoding(headers);
  const sidecar = await resolveEncodedSidecar(req, filePath, contentType);
  if (!sidecar) {
    const file = Bun.file(filePath);
    //? Bun sizes a file body only when it sends it, so without this the compressors never see the 4 MiB cap.
    headers.set("Content-Length", String(file.size));
    return new Response(file, { headers });
  }
  headers.set("Content-Encoding", sidecar.encoding);
  if (req.headers.has("range")) {
    const bytes = await sidecar.file.bytes();
    const whole = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    headers.set("Content-Length", String(whole.byteLength));
    return new Response(whole, { headers });
  }
  headers.set("Content-Length", String(sidecar.size));
  return new Response(sidecar.file, { headers });
};
