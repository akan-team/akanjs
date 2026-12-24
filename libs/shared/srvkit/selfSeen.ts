import { Logger } from "akanjs/common";

export type SelfSeenRecorder = (userId: string) => Promise<unknown>;

/** Tells when a member was last here, by any call their own browser or app makes, at most once in ten minutes each. */
export class SelfSeen {
  static readonly quietMs = 10 * 60_000;
  static readonly #keptNum = 10_000;
  static readonly #logger = new Logger("SelfSeen");
  static readonly #seenAt = new Map<string, number>();
  static #record: SelfSeenRecorder | null = null;

  static use(record: SelfSeenRecorder | null) {
    SelfSeen.#record = record;
    SelfSeen.#seenAt.clear();
  }

  static note(userId: string, now = Date.now()) {
    const record = SelfSeen.#record;
    if (!record) return;
    const seenAt = SelfSeen.#seenAt.get(userId);
    if (seenAt !== undefined && now - seenAt < SelfSeen.quietMs) return;
    SelfSeen.#seenAt.delete(userId);
    SelfSeen.#seenAt.set(userId, now);
    const [oldest] = SelfSeen.#seenAt.keys();
    if (SelfSeen.#seenAt.size > SelfSeen.#keptNum && oldest !== undefined) SelfSeen.#seenAt.delete(oldest);
    void Promise.resolve()
      .then(() => record(userId))
      .catch((error: unknown) => SelfSeen.#logger.warn(`user ${userId} not marked seen - ${(error as Error).message}`));
  }
}
