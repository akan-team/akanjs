import { deepCopy } from "./requestScope";

interface Write {
  to: string;
  args: Map<string, unknown>;
}
interface AnsweredWrite extends Write {
  answer: unknown;
}

//? More turns of the task than a page takes from an answer to signing somebody in with it, and from there to its end.
export const endOfTask = async () => {
  for (let turn = 0; turn < 50; turn++) await undefined;
};

/**
 * In an app, the write whose answer signed somebody in or out while a page was on its way. The page is asked for again
 * for whoever is there now, and makes the write again where it was its own: a code works once, and a guest would be
 * another. So it is handed the answer that it had.
 */
export class PageWrite {
  static #onTheirWay = 0;
  static #answered: AnsweredWrite | null = null;
  static #kept: (AnsweredWrite & { isStillTheirs: () => boolean; isAskedAgain: boolean }) | null = null;

  /** A page, or a layer of one, is on its way, in place of one that was asked for somebody gone where `isAskedAgain`. */
  static begin(isAskedAgain: boolean) {
    PageWrite.#onTheirWay += 1;
    if (PageWrite.#kept && isAskedAgain) PageWrite.#kept.isAskedAgain = true;
  }

  /** `isOfNow` where it was asked for after the account last moved. */
  static end(isOfNow: boolean) {
    PageWrite.#onTheirWay -= 1;
    if (isOfNow && !PageWrite.#onTheirWay) PageWrite.#kept = null;
  }

  /** The account passes to others in this very task. */
  static moved(isStillTheirs: () => boolean) {
    const answered = PageWrite.#answered;
    PageWrite.#kept = answered && { ...answered, isStillTheirs, isAskedAgain: false };
  }

  static async send(write: Write, send: () => Promise<unknown>): Promise<unknown> {
    const kept = PageWrite.#kept;
    if (kept?.isAskedAgain && kept.isStillTheirs() && PageWrite.#isSame(kept, write)) {
      PageWrite.#kept = null;
      return kept.answer;
    }
    const answer = await send();
    if (PageWrite.#onTheirWay) void PageWrite.#note({ ...write, answer: deepCopy(answer) });
    return answer;
  }

  static async #note(answered: AnsweredWrite) {
    PageWrite.#answered = answered;
    await endOfTask();
    if (PageWrite.#answered === answered) PageWrite.#answered = null;
  }

  static #isSame(kept: Write, { to, args }: Write): boolean {
    return kept.to === to && JSON.stringify([...kept.args]) === JSON.stringify([...args]);
  }
}
