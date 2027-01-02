/**
 * The pages a gateway under `akan start` still owes. Every server edit stops it at once, and a tab whose page is cut
 * short stays on the browser's own error page, which never asks again.
 */
export class OwedPages {
  readonly #owed = new Set<() => void>();
  #areLetGo = false;

  get areLetGo() {
    return this.#areLetGo;
  }

  /** The answer, or `instead` if the gateway stops first. */
  async answerOr(answer: Promise<Response>, instead: () => Response): Promise<Response> {
    const { promise, resolve } = Promise.withResolvers<Response>();
    const letGo = () => resolve(instead());
    this.#owed.add(letGo);
    try {
      return await Promise.race([answer, promise]);
    } finally {
      this.#owed.delete(letGo);
    }
  }

  async letGo() {
    this.#areLetGo = true;
    if (!this.#owed.size) return;
    for (const letGo of this.#owed) letGo();
    //? The answers leave within this turn of the loop, and the port closes after it.
    await Bun.sleep(1);
  }
}
