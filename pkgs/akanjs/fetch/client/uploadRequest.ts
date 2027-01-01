import { isServerReached } from "./serverReach";

//* A page asleep runs no timer, so its silence is counted in turns of one and not read off a clock.
const turnMs = 5_000;
const turnsAMinute = 60_000 / turnMs;
//* A server may put the files away before it answers, which takes it minutes.
const answerMs = 600_000;
const reachMs = 30_000;
const bodilessStatuses = [204, 205, 304];

//? Of all uploads of the page: those that share a slow line stand still while another one's part goes.
let moves = 0;

const answerOf = (xhr: XMLHttpRequest): Response => {
  const headers = new Headers();
  for (const line of xhr.getAllResponseHeaders().split("\r\n")) {
    const end = line.indexOf(":");
    if (end > 0) headers.append(line.slice(0, end), line.slice(end + 1).trim());
  }
  const body = bodilessStatuses.includes(xhr.status) ? null : (xhr.response as ArrayBuffer);
  return new Response(body, { status: xhr.status, headers });
};

/**
 * Sends files as `fetch` does, and rejects as it does for a lost line once nothing of them has gone out for a minute.
 * After the last byte the server has ten, or the endpoint's own `timeout`, while it still answers a small request.
 */
//? `fetch` tells nothing of a body on its way: without this a silent line keeps the form that waits for the file.
export const sendUpload = async (
  url: string,
  { method = "POST", headers, body, signal }: RequestInit,
  declaredTimeout = 0,
): Promise<Response> => {
  signal?.throwIfAborted();
  const xhr = new XMLHttpRequest();
  const settled = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const lose = () => reject(new DOMException("The upload was lost on its way.", "NetworkError"));
      //? A service worker that sends the call on by itself lets the page hear of none of this.
      const isHeard = !("serviceWorker" in navigator && navigator.serviceWorker.controller);
      let limit = isHeard ? turnsAMinute : Number.POSITIVE_INFINITY;
      let quiet = 0;
      let seen = moves;
      const turn = () => {
        quiet = seen === moves ? quiet + 1 : 0;
        seen = moves;
        if (quiet >= limit) lose();
        else if (limit > turnsAMinute && quiet && quiet % turnsAMinute === 0)
          void isServerReached(url, reachMs).then((reached) => reached || lose());
      };
      timer = setInterval(turn, turnMs);
      xhr.upload.onprogress = ({ loaded, total }) => {
        moves += 1;
        limit = loaded >= total ? Math.max(answerMs, declaredTimeout) / turnMs : turnsAMinute;
      };
      xhr.onload = () => resolve();
      xhr.onerror = lose;
      //? A request from before the line went away is seldom answered after it is back.
      const hurry = () => {
        if (Number.isFinite(limit)) quiet = Math.max(quiet, limit - turnsAMinute);
      };
      window.addEventListener("online", hurry, { signal: settled.signal });
      signal?.addEventListener("abort", () => reject(signal.reason as Error), { signal: settled.signal });
      xhr.open(method, url);
      xhr.responseType = "arraybuffer";
      for (const [name, value] of new Headers(headers)) xhr.setRequestHeader(name, value);
      xhr.send(body as XMLHttpRequestBodyInit);
    });
    return answerOf(xhr);
  } catch (error) {
    xhr.abort();
    throw error;
  } finally {
    clearInterval(timer);
    settled.abort();
  }
};
