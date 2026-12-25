import type { BrowserErrorKind, BrowserErrorShell } from "../signal/browserError";
import { ReportText } from "./reportText";

export interface ClientErrorTarget {
  url: string;
  shell: BrowserErrorShell;
}

export class RscClientErrorSender {
  static readonly path = "/_akan/client-report";
  static readonly maxBytes = 8_192;
  static readonly #idLimit = 5;
  static readonly #limits = { name: 100, message: 1_000, stack: 4_000, digest: 64 } as const;
  #requestId: string;
  readonly #target: ClientErrorTarget | null;
  readonly #sent = new Set<string>();
  readonly #seen = new WeakSet<object>();

  constructor(requestId: string, target: ClientErrorTarget | null = null) {
    this.#requestId = requestId;
    this.#target = target;
  }

  /** Resolves true once the server took the report or wants none of it, and false when a limit or a failure turned it away. */
  async send(error: unknown, kind: BrowserErrorKind, routeId: string | null): Promise<boolean> {
    if (typeof error === "object" && error !== null) {
      if (this.#seen.has(error)) return false;
      this.#seen.add(error);
    }
    const { name, message, stack, digest } = RscClientErrorSender.#fields(error, kind);
    //? What ended a run is told by its frames alone: the name is often just SIGSEGV, and the message the app's version.
    const signature = [kind, name, message, ...(kind === "crash" ? [stack] : [])].join("\n");
    if (this.#sent.size >= RscClientErrorSender.#idLimit || this.#sent.has(signature)) return false;
    this.#sent.add(signature);
    const shell = this.#target ? { shell: this.#target.shell } : {};
    const report = { routeId, kind, name, message, digest, ...shell };
    return await this.#deliver(report, stack).catch(() => false);
  }

  async #deliver(report: object, stack: string | null): Promise<boolean> {
    const res = await this.#post(report, stack);
    //? The server takes this id no longer: signed too long ago, or before it was started again. It answers with one it
    //? takes, and the report goes once more, never a third time.
    const requestId = res?.status === 200 ? await res.text() : "";
    if (!requestId) return !!res?.ok;
    this.#requestId = requestId;
    //? Another id is no taking: a replica with a key of its own answers so.
    return (await this.#post(report, stack))?.status === 204;
  }

  async #post(report: object, stack: string | null): Promise<Response | null> {
    const body = [stack, stack?.slice(0, 1_000), null]
      .map((cut) => JSON.stringify({ requestId: this.#requestId, ...report, stack: cut ?? null }))
      .find((text) => new TextEncoder().encode(text).byteLength <= RscClientErrorSender.maxBytes);
    if (!body) return null;
    //? A string body goes as `text/plain`, which a page sends with no preflight and the server takes alone.
    //? Never `no-cors` to a shell's server: under `no-referrer` WebKit then sends `Origin: null`, which the route refuses.
    return await fetch(this.#target?.url ?? RscClientErrorSender.path, {
      method: "POST",
      body,
      keepalive: true,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  }

  //? A digest marks a route control or a server error streamed into the page, which the server already reported.
  static isReportedByServer(error: unknown, kind: BrowserErrorKind): boolean {
    const digest = (error as { digest?: unknown } | null)?.digest;
    return typeof digest === "string" && (kind !== "recoverable" || digest.startsWith("AKAN_"));
  }

  static #fields(error: unknown, kind: BrowserErrorKind) {
    const limits = RscClientErrorSender.#limits;
    //? Best effort before anything leaves the page; the server scrubs what arrives again.
    const text = (value: unknown, limit: number) =>
      typeof value === "string"
        ? ReportText.scrub(value.slice(0, RscClientErrorSender.maxBytes)).slice(0, limit)
        : null;
    //? The end of a run comes as the fields the shell kept of it: nothing in this page threw an error.
    if (!(error instanceof Error) && kind !== "crash")
      return {
        name: "NonError",
        message: text(RscClientErrorSender.#describe(error), limits.message) ?? "",
        stack: null,
        digest: null,
      };
    const { name, message, stack, digest } = error as Error & { digest?: unknown };
    return {
      name: text(name, limits.name) ?? "Error",
      message: text(message, limits.message) ?? "",
      stack: text(stack, limits.stack),
      digest: text(digest, limits.digest),
    };
  }

  static #describe(value: unknown): string {
    try {
      return String(value).slice(0, RscClientErrorSender.#limits.message);
    } catch {
      return typeof value;
    }
  }
}
