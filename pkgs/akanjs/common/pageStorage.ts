/** The page's storage, `null` where the browser refuses it: there, reading the property itself throws. */
export const pageStorage = (kind: "localStorage" | "sessionStorage"): Storage | null => {
  try {
    return window[kind];
  } catch {
    return null;
  }
};

//? A sandboxed frame without `allow-same-origin` throws on `document.cookie`, read or written.
export const readPageCookies = (): string => {
  try {
    return document.cookie;
  } catch {
    return "";
  }
};
export const writePageCookie = (cookie: string) => {
  try {
    // eslint-disable-next-line unicorn/no-document-cookie -- the one write Akan's cookie helpers go through.
    document.cookie = cookie;
  } catch {}
};
