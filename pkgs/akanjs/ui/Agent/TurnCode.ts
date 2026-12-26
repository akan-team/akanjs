/** What speaks to the server for a turn, fetched as a chat or a zone mounts, for any other session at its first turn. */
export class TurnCode {
  static async read() {
    return (await import("./appTurn")).appTurn;
  }

  static async preload(): Promise<void> {
    await TurnCode.read().catch(() => undefined);
  }

  //? The page's own listener reports it, and loads a document for a script a deploy took.
  static tell(error: unknown) {
    void Promise.reject(error);
  }
}
