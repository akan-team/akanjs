const socketAfterMs = 5_000;

const opensSocket = async (url: string, signal: AbortSignal) => {
  await new Promise((resolve) => setTimeout(resolve, socketAfterMs));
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
//? Over HTTP/1.1 a browser opens six connections to a server, and where slow answers hold them all this request waits
//? as well. A socket is not counted among them, so a caller that may hold them names the server's `socketUrl`.
export const isServerReached = async (url: string, ms: number, socketUrl?: string): Promise<boolean> => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    const page = typeof location === "undefined" ? undefined : location.href;
    const { href } = new URL("/_akan/app/health", new URL(url.replace(/^ws/, "http"), page));
    const request = { method: "HEAD", mode: "no-cors", cache: "no-store", signal: limit.signal } as const;
    await Promise.any([fetch(href, request), ...(socketUrl ? [opensSocket(socketUrl, limit.signal)] : [])]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    limit.abort();
  }
};
