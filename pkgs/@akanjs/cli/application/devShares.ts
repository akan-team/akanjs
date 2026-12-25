import { Logger } from "akanjs/common";

/** The public URLs `akan start --share` opened, and what became of them since. */
export class DevShares {
  readonly #urls = new Map<string, string>();
  #tell = (text: string) => Logger.rawLog(text, undefined, "error");

  add(app: string, url: string) {
    this.#urls.set(app, url);
  }

  urlOf(app: string) {
    return this.#urls.get(app) ?? null;
  }

  /** The full-screen view owns the terminal, so a session tells through it. */
  tellThrough(tell: (text: string) => void) {
    this.#tell = tell;
  }

  lost(app: string, reason: string) {
    this.#tell(`${app}: tunnel disconnected (${reason}); reconnecting`);
  }

  ended(app: string, reason: string) {
    const url = this.#urls.get(app);
    this.#urls.delete(app);
    this.#tell(`${app} is no longer shared at ${url}. ${reason}. \`akan tunnel ${app}\` shares it again.`);
  }
}
