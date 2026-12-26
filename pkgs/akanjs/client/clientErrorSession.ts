import type { BrowserErrorKind } from "../signal/browserError";
import { type ClientErrorTarget, RscClientErrorSender } from "./rscClientErrorSender";

/** Sends a page's errors for as long as it is open: five different ones each half hour, under an id of that half hour. */
export class ClientErrorSession {
  //? The server counts five reports for an id too, for as long as it takes it, so a new count needs a new id.
  static readonly windowMs = 30 * 60_000;
  //? An error is often the network going away, so an ask the server never heard or turned away is made again sooner.
  static readonly retryMs = 60_000;
  readonly #shell: ClientErrorTarget | null;
  #sender: Promise<RscClientErrorSender | boolean> | null = null;
  #askAgainAt = 0;

  /** `requestId` is the id a web page's document came with; a shell's page, whose document has none, asks for its first. */
  constructor(shell: ClientErrorTarget | null, requestId?: string) {
    this.#shell = shell;
    if (!requestId) return;
    this.#sender = Promise.resolve(new RscClientErrorSender(requestId, shell));
    this.#askAgainAt = Date.now() + ClientErrorSession.windowMs;
  }

  /** Resolves false for a report the server never heard or turned away, and true for one it took or wants none of. */
  async send(error: unknown, kind: BrowserErrorKind, routeId: string | null): Promise<boolean> {
    if (RscClientErrorSender.isReportedByServer(error, kind)) return true;
    const now = Date.now();
    if (!this.#sender || now >= this.#askAgainAt) {
      this.#askAgainAt = now + ClientErrorSession.windowMs;
      this.#sender = this.#ask()
        .catch(() => false)
        .then((sender) => {
          if (!sender) this.#askAgainAt = now + ClientErrorSession.retryMs;
          return sender;
        });
    }
    const sender = await this.#sender;
    return typeof sender === "boolean" ? sender : await sender.send(error, kind, routeId);
  }

  /** Resolves a boolean where there is no id to send with, as `send` does. */
  async #ask(): Promise<RscClientErrorSender | boolean> {
    //? The server answers a web page's report with an id when it names none it takes. A shell's page asks by a GET.
    const res = await fetch(this.#shell?.url ?? RscClientErrorSender.path, {
      ...(this.#shell ? {} : { method: "POST", body: "{}" }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    const requestId = res.status === 200 ? (await res.text()).trim() : "";
    return requestId ? new RscClientErrorSender(requestId, this.#shell) : res.ok;
  }
}
