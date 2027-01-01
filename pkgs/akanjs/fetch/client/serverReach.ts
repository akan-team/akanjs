const opensSocket = async (url: string, afterMs: number, signal: AbortSignal) => {
  await new Promise((resolve) => setTimeout(resolve, afterMs));
  signal.throwIfAborted();
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onclose = reject;
      signal.addEventListener("abort", reject);
    });
  } finally {
    socket.close();
  }
};

/** Whether the server behind a call's or a socket's `url` answers a small request within `ms`. */
//? Any answer will do, even an opaque one or another server's 404; a gateway gives this one without the app.
//? This request may wait behind six slow answers, all a browser opens to a server over HTTP/1.1, or go by a connection
//? that is kept from before and silent by now. A socket opens one of its own, so a caller with a `socketUrl` names it.
export const isServerReached = async (url: string, ms: number, socketUrl?: string): Promise<boolean> => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    const page = typeof location === "undefined" ? undefined : location.href;
    const { href } = new URL("/_akan/app/health", new URL(url.replace(/^ws/, "http"), page));
    const request = { method: "HEAD", mode: "no-cors", cache: "no-store", signal: limit.signal } as const;
    await Promise.any([
      fetch(href, request),
      ...(socketUrl ? [opensSocket(socketUrl, Math.min(5_000, ms / 2), limit.signal)] : []),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    limit.abort();
  }
};
