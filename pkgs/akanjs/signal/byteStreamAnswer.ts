import { ByteStream, type ByteStreamDownload, type ByteStreamOption, getNonArrayModel, ScalarError } from "akanjs/base";
import { contentDispositionOf } from "./contentDisposition";
import type { EndpointInfo } from "./endpointInfo";
import { Exception } from "./exception";
import { HttpPeer } from "./httpPeer";
import type { SignalContext } from "./signalContext";
import { SignalContractError } from "./signalContractError";
import { SignalDeclarationError } from "./signalDeclarationError";

type Bytes = ReadableStream<Uint8Array>;

// The answer of an endpoint that declares `ByteStream`: opened inside the call, up to the first byte, so what fails
// before it is the endpoint's own error; from there on the caller's reads drive the source.
export class ByteStreamAnswer {
  static readonly #exposedHeaders = `content-disposition, ${ByteStream.sizeHeader}`;
  static readonly #openings = new WeakMap<SignalContext, AbortController>();

  static declares(endpointInfo: EndpointInfo): boolean {
    return (endpointInfo.returns.returnRef as unknown) === ByteStream;
  }

  static assertDeclared(type: string, returnRef: unknown, { cache, nullable }: { cache?: number; nullable?: boolean }) {
    const [single, arrDepth] = getNonArrayModel(returnRef as never);
    if (single !== ByteStream) return;
    const refuse = (reason: string) => {
      throw new SignalDeclarationError("invalidStream", `${type}(ByteStream) ${reason}`);
    };
    if (type !== "query" && type !== "mutation") refuse("has no HTTP answer to stream: declare a query or a mutation");
    if (arrDepth) refuse("is one stream, never a list: declare ByteStream itself, and send an archive for many files");
    if (cache) refuse("cannot take `cache`: a stream is read once, so there is nothing to keep");
    if (nullable) refuse("cannot be nullable: throw an `Err` when there is nothing to send");
  }

  static refuseArg(name: string, argRef: unknown) {
    if (argRef !== ByteStream) return;
    throw new SignalDeclarationError(
      "invalidStream",
      `Argument "${name}" is a ByteStream, which is only a return: take Upload for a file, or Binary for bytes`,
    );
  }

  //? Run a second time under the key, it would send the work again as if it were the kept answer.
  static refuseIdempotencyKey(context: SignalContext) {
    if (ByteStreamAnswer.declares(context.endpointInfo))
      throw new Exception.BadRequest(`"${context.key}" streams its answer, which no Idempotency-Key can replay`);
  }

  /** The call was answered without this stream, so its source is let go now or as soon as the handler returns it. */
  static abandon(context: SignalContext, reason: unknown) {
    if (ByteStreamAnswer.declares(context.endpointInfo)) ByteStreamAnswer.#openingOf(context).abort(reason);
  }

  static async open(context: SignalContext, result: unknown): Promise<Response> {
    if (result instanceof Response) return await ByteStreamAnswer.#openResponse(context, result);
    const { source, option } = ByteStreamAnswer.#sourceOf(context, result);
    if (source instanceof ReadableStream)
      return await ByteStreamAnswer.#openStream(context, source, { headers: ByteStreamAnswer.#headersOf(option) });
    const headers = ByteStreamAnswer.#headersOf({
      ...option,
      contentType: option.contentType ?? (source.type || undefined),
      size: option.size ?? (Number.isFinite(source.size) ? source.size : undefined),
    });
    //? An S3 file knows no size, and as a Response body Bun answers it with a redirect to its presigned URL.
    if (!Number.isFinite(source.size))
      return await ByteStreamAnswer.#openStream(context, source.stream() as Bytes, { headers });
    //? Bun finds a missing or unreadable file only as it sends it, past any `Err`; `stat` as well as a read, since a
    //? missing file whose size was asked for reads as an empty one.
    if ("stat" in source) await (source as Bun.BunFile).stat();
    await source.slice(0, 1).arrayBuffer();
    headers.set("content-length", String(source.size));
    return new Response(source, { headers });
  }

  static async #openResponse(context: SignalContext, response: Response) {
    if (!response.body) return response;
    const headers = new Headers(response.headers);
    const length = headers.get("content-length");
    if (length && !headers.has("content-encoding")) headers.set(ByteStream.sizeHeader, length);
    headers.append("access-control-expose-headers", ByteStreamAnswer.#exposedHeaders);
    const { status, statusText } = response;
    return await ByteStreamAnswer.#openStream(context, response.body, { status, statusText, headers });
  }

  static #sourceOf(context: SignalContext, result: unknown): Pick<ByteStreamDownload, "source" | "option"> {
    const { source, option } = ByteStream.isDownload(result) ? result : { source: result, option: {} };
    if (source instanceof ReadableStream || source instanceof Blob) return { source, option };
    throw new SignalContractError(
      "invalidStream",
      `${context.endpointInfo.type} ${context.key} declares ByteStream and returned ${source === null ? "null" : typeof source}: return a ReadableStream, a Blob or Bun.file(...), or a Response`,
    );
  }

  static #headersOf({ contentType = "application/octet-stream", fileName, size, inline }: ByteStreamOption) {
    if (!/^[\w.+-]+\/[\w.+-]+(?:\s*;[\x20-\x7e]*)?$/.test(contentType))
      throw new ScalarError("invalidValue", `Invalid ByteStream contentType: ${JSON.stringify(contentType)}`);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 0))
      throw new ScalarError("invalidValue", `Invalid ByteStream size: ${size}`);
    return new Headers({
      "content-type": contentType,
      "content-disposition": contentDispositionOf({ fileName, inline }),
      "x-content-type-options": "nosniff",
      "access-control-expose-headers": ByteStreamAnswer.#exposedHeaders,
      ...(size === undefined ? {} : { [ByteStream.sizeHeader]: String(size) }),
    });
  }

  static async #openStream(context: SignalContext, source: Bytes, init: ResponseInit): Promise<Response> {
    const { signal: gone } = context.getHttpContext().req;
    const { signal: abandoned } = ByteStreamAnswer.#openingOf(context);
    const reader = source.getReader();
    const leave = () => void reader.cancel(gone.aborted ? gone.reason : abandoned.reason).catch(() => undefined);
    const signals = [gone, abandoned];
    const release = () => {
      for (const signal of signals) signal.removeEventListener("abort", leave);
    };
    for (const signal of signals) signal.addEventListener("abort", leave, { once: true });
    if (gone.aborted || abandoned.aborted) leave();
    let first: Awaited<ReturnType<typeof reader.read>> | null;
    try {
      first = await reader.read();
      while (!first.done && first.value.byteLength === 0) first = await reader.read();
    } catch (error) {
      release();
      throw error;
    }
    if (abandoned.aborted) throw abandoned.reason;
    if (gone.aborted) return new Response(null, { status: 499 });
    if (!first.done && !ArrayBuffer.isView(first.value)) {
      release();
      await reader.cancel().catch(() => undefined);
      throw new SignalContractError(
        "invalidStream",
        `${context.endpointInfo.type} ${context.key} streams ${typeof first.value} chunks: a ByteStream is a ReadableStream<Uint8Array>`,
      );
    }
    let failed = false;
    let cancelled = false;
    const left = () => cancelled || gone.aborted || abandoned.aborted;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          try {
            const { value, done } = first ?? (await reader.read());
            first = null;
            //? Bun has already closed the body of a caller who left, and a second close or a chunk throws.
            if (left()) return release();
            if (!done) return controller.enqueue(value);
            release();
            controller.close();
          } catch (error) {
            release();
            if (left()) return;
            //? The head is out, so the caller sees a broken transfer and only this line says why.
            context.adaptor.logger.error(`${context.key} stopped streaming: ${String(error)}`);
            failed = true;
            //? Errored while it still holds unsent bytes, Bun leaves the caller waiting for good, whatever the idle
            //? limit: the stream stays pending instead and the connection is closed under it.
            if (!HttpPeer.cut(context.getHttpContext().req)) return controller.error(error);
            await new Promise<void>(() => undefined);
          }
        },
        cancel: async (reason) => {
          cancelled = true;
          release();
          if (!failed) await reader.cancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, init);
  }

  static #openingOf(context: SignalContext): AbortController {
    const opening = ByteStreamAnswer.#openings.get(context) ?? new AbortController();
    ByteStreamAnswer.#openings.set(context, opening);
    return opening;
  }
}
