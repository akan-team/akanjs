import { storage } from "akanjs/client";

/** Who turned push off on this installation. The system's permission stays granted, so without this the next visit registers the device again. */
export class PushOff {
  static readonly #keyOf = (userId: string) => `akan:pushOff:${userId}`;

  static async has(userId: string) {
    return !!(await storage.getItem(PushOff.#keyOf(userId)));
  }

  static async keep(userId: string, isOff: boolean) {
    if (isOff) await storage.setItem(PushOff.#keyOf(userId), "1");
    else await storage.removeItem(PushOff.#keyOf(userId));
  }
}
