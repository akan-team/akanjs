import { liveReadHeader } from "../common/websocketContract";

export class LiveReadCursor {
  static readonly #cursors = new WeakMap<object, string>();

  static put(result: object, cursor: string) {
    LiveReadCursor.#cursors.set(result, cursor);
  }

  static stamp<Sent>(result: unknown, response: Sent): Sent {
    const cursor = result && typeof result === "object" ? LiveReadCursor.#cursors.get(result) : undefined;
    if (cursor && response instanceof Response) response.headers.set(liveReadHeader, cursor);
    return response;
  }
}
