import { makeWsUri } from "./requestScope";
import { turnMs, turnsAMinute, UploadLine, type UploadOnLine } from "./uploadLine";

//* A server may put the files away before it answers, which takes it minutes.
const answerMs = 600_000;
const bodilessStatuses = [204, 205, 304];

export interface UploadOptions {
  /** Where the server's API begins. */
  server: string;
  declaredTimeout?: number;
}

const headOf = (xhr: XMLHttpRequest): ResponseInit & { status: number } => {
  const headers = new Headers();
  for (const line of xhr.getAllResponseHeaders().split("\r\n")) {
    const end = line.indexOf(":");
    if (end > 0) headers.append(line.slice(0, end), line.slice(end + 1).trim());
  }
  return { status: xhr.status, headers };
};

const lost = (message: string) => new DOMException(message, "NetworkError");
const brokenOff = (head: ResponseInit) =>
  new Response(new ReadableStream({ start: (body) => body.error(lost("The answer broke off.")) }), head);

/**
 * Sends files as `fetch` does, and rejects as it does for a lost line once nothing of them, nor of the page's other
 * uploads there, has gone out for a minute. After the last byte the server has ten, or the endpoint's own `timeout`,
 * while it still answers a small request.
 */
//? `fetch` tells nothing of a body on its way: without this a silent line keeps the form that waits for the file.
export const sendUpload = async (
  url: string,
  { method = "POST", headers, body, signal }: RequestInit,
  { server, declaredTimeout = 0 }: UploadOptions,
): Promise<Response> => {
  signal?.throwIfAborted();
  const line = UploadLine.to(url, makeWsUri(server.replace(/\/$/, "")));
  const xhr = new XMLHttpRequest();
  const settled = new AbortController();
  let leave: (() => void) | undefined;
  try {
    return await new Promise<Response>((resolve, reject) => {
      let head: ReturnType<typeof headOf> | undefined;
      const lose = () => (head ? resolve(brokenOff(head)) : reject(lost("The upload was lost on its way.")));
      const answerTurns = Math.max(answerMs, declaredTimeout) / turnMs;
      //? One that waits for a connection, of six over HTTP/1.1, tells nothing until its turn comes, and one that a
      //? service worker sends on by itself never does.
      const isTold = !("serviceWorker" in navigator && navigator.serviceWorker.controller);
      const limit = isTold ? answerTurns : Number.POSITIVE_INFINITY;
      const upload: UploadOnLine = { quiet: 0, limit, isWhole: false, lose };
      leave = line.join(upload);
      xhr.upload.onprogress = ({ loaded, total }) => {
        line.sign();
        upload.isWhole = loaded >= total;
        upload.limit = upload.isWhole ? answerTurns : turnsAMinute;
      };
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== xhr.HEADERS_RECEIVED) return;
        head = headOf(xhr);
        line.sign();
      };
      xhr.onprogress = () => line.sign();
      xhr.onload = () => {
        const answer = headOf(xhr);
        const isBodiless = bodilessStatuses.includes(answer.status);
        resolve(new Response(isBodiless ? null : (xhr.response as ArrayBuffer), answer));
      };
      xhr.onerror = lose;
      signal?.addEventListener("abort", () => reject(signal.reason as Error), { signal: settled.signal });
      xhr.open(method, url);
      xhr.responseType = "arraybuffer";
      for (const [name, value] of new Headers(headers)) xhr.setRequestHeader(name, value);
      xhr.send(body as XMLHttpRequestBodyInit);
    });
  } finally {
    xhr.abort();
    leave?.();
    settled.abort();
  }
};
