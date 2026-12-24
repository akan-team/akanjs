import { isUnreachable, LineReturn, Logger } from "akanjs/common";

interface MissedList {
  name: string;
  read: () => Promise<void>;
  isStale: () => boolean;
}

/** Reads a list whose events were missed; a read given up on is owed until the line is back or the tab is shown. */
export class LiveCatchUp {
  readonly #list: MissedList;
  readonly #line = new LineReturn(
    () => {
      if (this.#list.isStale()) void this.run();
    },
    { timedAttempts: 0 },
  );
  #isStopped = false;

  constructor(list: MissedList) {
    this.#list = list;
  }

  async run() {
    this.#line.settle();
    try {
      await this.#list.read();
    } catch (error) {
      const reason = error instanceof Error ? error.message : error;
      Logger.warn(`${this.#list.name} could not be read again after a reconnect: ${reason}`);
      if (!this.#isStopped && isUnreachable(error)) this.#line.owe();
    }
  }

  stop() {
    this.#isStopped = true;
    this.#line.settle();
  }
}
