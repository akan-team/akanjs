/** Uploads on their way into an editor, so that a submit pressed meanwhile waits for the pictures it was meant to carry. */
export class UploadTurn {
  static readonly #runningOf = new WeakMap<object, Set<Promise<boolean>>>();

  static isRunning(editor: object) {
    return !!UploadTurn.#runningOf.get(editor)?.size;
  }

  static async run(editor: object, insert: () => Promise<boolean>) {
    const running = UploadTurn.#runningOf.get(editor) ?? new Set();
    UploadTurn.#runningOf.set(editor, running);
    const turn = insert();
    running.add(turn);
    await turn.finally(() => running.delete(turn));
  }

  /** False when one of them failed: the text would go out without a file its writer put there. */
  static async settle(editor: object) {
    let isWhole = true;
    // A paste of several files uploads them one after another, so the next one starts only now.
    while (UploadTurn.isRunning(editor)) {
      const landed = await Promise.all(UploadTurn.#runningOf.get(editor) ?? []);
      isWhole = isWhole && landed.every(Boolean);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return isWhole;
  }
}
