const limitBytes = 64 * 1024;
let keptBytes = 0;

/**
 * Whether the browser may go on sending `body` once its page is gone, and what gives its room back. It carries 64 KB of
 * these at once and fails a request past that, which then goes as any other does; so does one with a file, whose size
 * is not told before it is sent.
 */
export const keepBody = (body: BodyInit | null | undefined): (() => void) | null => {
  if (body && typeof body !== "string") return null;
  const bytes = body ? new Blob([body]).size : 0;
  if (keptBytes + bytes > limitBytes) return null;
  keptBytes += bytes;
  return () => {
    keptBytes -= bytes;
  };
};
