import { isRecord } from "./isRecord";
import { sessionTokenContract } from "./sessionTokenContract";

export interface EnclosedCallData {
  method: string;
  headers: Record<string, string>;
  body: string;
}

const type = "text/plain;akan=call";
const methods: ReadonlySet<string> = new Set(["GET", "POST"]);
//? Security: a proxy overwrites a forged `x-real-ip` or `x-forwarded-for`, and never sees one that is enclosed.
const headerNames: ReadonlySet<string> = new Set([
  "accept",
  "authorization",
  "content-type",
  "idempotency-key",
  sessionTokenContract.header,
]);

//* A call whose method, headers and body are the plain text of a POST to its own address: with a token in it, the one
//* kind a browser sends across origins without asking first (a CORS preflight, one round trip for each new address).
/** @internal */
export const enclosedCallContract = {
  type,
  isType: (contentType: string | null): boolean => contentType === type,
  /** Tells a page of another origin how to send the calls after this one. */
  header: "x-akan-enclosed",
  words: {
    taken: "taken",
    /** Taken here, while a replica that does not take them may still run beside this one: a page begins later. */
    soon: "soon",
    /** This read is cached under its own address, so it is asked for by itself. */
    apart: "apart",
  },
  maxBytes: 64 * 1024,
  carries: ({ method, headers }: Pick<EnclosedCallData, "method" | "headers">): boolean =>
    methods.has(method) && Object.keys(headers).every((name) => headerNames.has(name.toLowerCase())),
  seal: ({ body, ...head }: EnclosedCallData): string => `${JSON.stringify(head)}\n${body}`,
  open: (text: string): EnclosedCallData | null => {
    const end = text.indexOf("\n");
    try {
      const head: unknown = JSON.parse(text.slice(0, Math.max(0, end)));
      if (!isRecord(head) || !isRecord(head.headers) || typeof head.method !== "string") return null;
      if (Object.values(head.headers).some((value) => typeof value !== "string")) return null;
      const headers = head.headers as Record<string, string>;
      const call = { method: head.method, headers, body: text.slice(end + 1) };
      return enclosedCallContract.carries(call) ? call : null;
    } catch {
      return null;
    }
  },
} as const;
