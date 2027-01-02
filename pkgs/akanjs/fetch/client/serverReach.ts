import { websocketHeartbeatContract } from "akanjs/common";

const opensSocket = async (url: string, afterMs: number, signal: AbortSignal, question?: string) => {
  await new Promise((resolve) => setTimeout(resolve, afterMs));
  signal.throwIfAborted();
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = question ? () => socket.send(question) : resolve;
      socket.onmessage = resolve;
      socket.onclose = reject;
      signal.addEventListener("abort", reject);
    });
  } finally {
    socket.close();
  }
};

const isDoneWithin = async (ms: number, ask: (signal: AbortSignal) => Promise<unknown>) => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    await ask(limit.signal);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    limit.abort();
  }
};

/** Whether the server behind a call's or a socket's `url` answers a small request within `ms`. */
//? Any answer will do, even an opaque one or another server's 404; a gateway gives this one without the app.
//? This request may wait behind six slow answers, all a browser opens to a server over HTTP/1.1, or go by a connection
//? that is kept from before and silent by now. A socket opens one of its own, so a caller with a `socketUrl` names it.
export const isServerReached = async (url: string, ms: number, socketUrl?: string): Promise<boolean> =>
  await isDoneWithin(ms, async (signal) => {
    const page = typeof location === "undefined" ? undefined : location.href;
    const { href } = new URL("/_akan/app/health", new URL(url.replace(/^ws/, "http"), page));
    const request = { method: "HEAD", mode: "no-cors", cache: "no-store", signal } as const;
    await Promise.any([
      fetch(href, request),
      ...(socketUrl ? [opensSocket(socketUrl, Math.min(5_000, ms / 2), signal)] : []),
    ]);
  });

/** Whether the app itself answers a question on a new socket within `ms`: a gateway opens one without the app. */
export const isAppReached = async (socketUrl: string, ms: number): Promise<boolean> =>
  await isDoneWithin(ms, async (signal) => {
    await opensSocket(socketUrl, 0, signal, JSON.stringify(websocketHeartbeatContract.makeRequest()));
  });
