/** Whether the cases run here: they start containers and take minutes, so `runOutages.ts` asks for them by name. */
export const areOutagesTried = process.env.AKAN_TRY_OUTAGES === "1";

export const outageTimeoutMs = 120_000;

/** What a test file opened, closed again in the reverse order. */
export class Opened {
  readonly #opened: { close: () => Promise<unknown> }[] = [];

  async add<T extends { close: () => Promise<unknown> }>(opening: Promise<T>) {
    const opened = await opening;
    this.#opened.unshift(opened);
    return opened;
  }

  async close() {
    for (const opened of this.#opened.splice(0)) await opened.close();
  }
}

export const timesOf = (log: string, line: RegExp) => log.split("\n").filter((text) => line.test(text)).length;
