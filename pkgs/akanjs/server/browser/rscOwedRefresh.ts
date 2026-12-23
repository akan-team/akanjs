export class RscOwedRefresh {
  #waiting: (() => void)[] = [];
  readonly #refresh: () => Promise<void> | undefined;

  constructor(refresh: () => Promise<void> | undefined) {
    this.#refresh = refresh;
  }

  owe(): Promise<void> {
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  async settle({ dropped }: { dropped: boolean }): Promise<void> {
    const waiting = this.#waiting.splice(0);
    if (!waiting.length) return;
    if (!dropped) await this.#refresh();
    for (const resolve of waiting) resolve();
  }
}
