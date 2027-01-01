/** Whether the server behind a call's or a socket's `url` answers a small request within `ms`. */
//? Any answer will do, even an opaque one or another server's 404; a gateway gives this one without the app.
export const isServerReached = async (url: string, ms: number): Promise<boolean> => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    const page = typeof location === "undefined" ? undefined : location.href;
    const { href } = new URL("/_akan/app/health", new URL(url.replace(/^ws/, "http"), page));
    await fetch(href, { method: "HEAD", mode: "no-cors", cache: "no-store", signal: limit.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};
