export interface EnclosedCallData {
  headers: Record<string, string>;
  body: string;
}
export interface EnclosedCallAddress {
  method: string;
  pathname: string;
}
export interface CallMove {
  status: number;
  location: string;
}

const type = "text/plain;akan=call";
const root = "/_akan/call";
const methods = ["GET", "POST"] as const;
const moved = "moved ";
//? Not `sessionTokenContract`'s: a module that this late-loaded file shares with a page's own files splits those.
const sessionTokenHeader = "x-akan-session-tokens";
//? Security: a proxy overwrites a forged `x-real-ip` or `x-forwarded-for`, and never sees one that is enclosed.
const headerNames: ReadonlySet<string> = new Set([
  "accept",
  "authorization",
  "content-type",
  "idempotency-key",
  sessionTokenHeader,
]);

//* A call whose headers and body are the plain text of a POST: with a token in it, the one kind a browser sends across
//* origins without asking first (a CORS preflight, one round trip for each new address). Its address is its own, not the
//* endpoint's, where a POST would shadow another endpoint, and where an older server might run it as a plain one.
/** @internal */
export const enclosedCallContract = {
  type,
  isType: (contentType: string | null): boolean => contentType === type,
  methods,
  /** Tells a page of another origin how to send the calls after this one. */
  //? Not `x-akan-enclosed`: a page of 4.0.8-rc.0 that hears it posts its calls to the endpoint's own address.
  header: "x-akan-enclosed-calls",
  words: {
    taken: "taken",
    /** Taken here, while a replica that does not take them may still run beside this one: a page begins later. */
    soon: "soon",
    /** This read is cached under its own address, so it is asked for by itself. */
    apart: "apart",
  },
  maxBytes: 64 * 1024,
  /** Under `/api`, `GET /api/room/1` is asked for at `/api/_akan/call/GET/room/1`. */
  addressOf: (base: string, method: string, address: string): string =>
    `${base}${root}/${method}${address.slice(base.length)}`,
  /** The call that is asked for at a path, or `null` where the path is an address like any other. */
  calledAt: (pathname: string): EnclosedCallAddress | null => {
    const at = pathname.indexOf(`${root}/`);
    if (at < 0) return null;
    const called = pathname.slice(at + root.length + 1);
    const method = methods.find((name) => called.startsWith(`${name}/`));
    return method ? { method, pathname: `${pathname.slice(0, at)}${called.slice(method.length)}` } : null;
  },
  /** A redirect in words: a page is never told where one leads. */
  moveTo: ({ status, location }: CallMove): string => `${moved}${status} ${location}`,
  moveIn: (word: string | null): CallMove | null => {
    if (!word?.startsWith(moved)) return null;
    const [status = "", ...location] = word.slice(moved.length).split(" ");
    return { status: Number(status), location: location.join(" ") };
  },
  carries: (method: string, headers: Record<string, string>): boolean =>
    methods.some((name) => name === method) &&
    Object.keys(headers).every((name) => headerNames.has(name.toLowerCase())),
  seal: ({ headers, body }: EnclosedCallData): string => `${JSON.stringify(headers)}\n${body}`,
  open: (text: string): EnclosedCallData | null => {
    const end = text.indexOf("\n");
    try {
      const headers: unknown = JSON.parse(text.slice(0, Math.max(0, end)));
      if (!headers || typeof headers !== "object" || Array.isArray(headers)) return null;
      if (Object.values(headers).some((value) => typeof value !== "string")) return null;
      if (Object.keys(headers).some((name) => !headerNames.has(name.toLowerCase()))) return null;
      return { headers: headers as Record<string, string>, body: text.slice(end + 1) };
    } catch {
      return null;
    }
  },
} as const;
