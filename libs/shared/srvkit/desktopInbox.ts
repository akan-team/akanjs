import { timingSafeEqual } from "node:crypto";
import { hashToken } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import type { CacheDatabase } from "akanjs/document";
import { WsCredentialRevocation } from "akanjs/server";
import type * as cnst from "../lib/cnst";

/** What waits for one person's desktop until the desktop confirms it, kept under the hash of the device's key. */
export class DesktopInbox {
  static readonly maxWaiting = 20;
  static readonly keptSeconds = 60 * 60;
  static readonly #topic = "desktopInbox";
  static readonly #keyPattern = /^[\w-]{43}$/;
  static readonly #tokenPattern = /^[0-9a-f]{64}$/;
  readonly #cache: CacheDatabase;

  constructor(cache: CacheDatabase) {
    this.#cache = cache;
  }

  static isToken(token: string) {
    return DesktopInbox.#tokenPattern.test(token);
  }

  //* Whoever reads the stored token holds a hash, and a hash of that hash is another one: only the device's key opens it.
  static opens(deviceKey: string | null | undefined, token: string) {
    if (!deviceKey || !DesktopInbox.#keyPattern.test(deviceKey) || !DesktopInbox.isToken(token)) return false;
    return DesktopInbox.isSameToken(hashToken(deviceKey), token);
  }

  static isSameToken(held: string, token: string) {
    const [heldBytes, tokenBytes] = [Buffer.from(held), Buffer.from(token)];
    return heldBytes.length === tokenBytes.length && timingSafeEqual(heldBytes, tokenBytes);
  }

  static latestOf(messages: cnst.DesktopMessage[]) {
    const taken = new Set<string>();
    const latest: cnst.DesktopMessage[] = [];
    for (const message of messages.toSorted((a, b) => (a.messageId < b.messageId ? 1 : -1))) {
      const slot = DesktopInbox.#slotOf(message);
      if (taken.has(slot)) continue;
      taken.add(slot);
      latest.unshift(message);
      if (latest.length === DesktopInbox.maxWaiting) break;
    }
    return latest;
  }

  static #slotOf({ messageId, title, tag }: cnst.DesktopMessage) {
    if (typeof title !== "string") return "badge";
    return tag ? `tag:${tag}` : `message:${messageId}`;
  }

  static #keyOf(userId: string, token: string) {
    return `${userId}:${token}`;
  }

  async add(userId: string, token: string, message: cnst.DesktopMessage, expireAt?: Date) {
    const longest = dayjs().add(DesktopInbox.keptSeconds, "second");
    const until = expireAt && longest.isAfter(expireAt) ? dayjs(expireAt) : longest;
    const key = DesktopInbox.#keyOf(userId, token);
    await this.#cache.hset(DesktopInbox.#topic, key, message.messageId, { ...message }, { expireAt: until });
    const waiting = await this.#all(key);
    const kept = new Set(DesktopInbox.latestOf(waiting).map(({ messageId }) => messageId));
    const replacedIds = waiting.map(({ messageId }) => messageId).filter((messageId) => !kept.has(messageId));
    await this.#drop(key, replacedIds);
  }

  async list(userId: string, token: string) {
    return DesktopInbox.latestOf(await this.#all(DesktopInbox.#keyOf(userId, token)));
  }

  async confirm(userId: string, token: string, messageIds: string[]) {
    await this.#drop(DesktopInbox.#keyOf(userId, token), messageIds);
  }

  /** The device was signed out or taken off: nothing waits for it any more, and its connection ends on every server. */
  async close(userId: string, tokens: string[]) {
    WsCredentialRevocation.revoke({ sha256: tokens });
    await Promise.all(
      tokens.map(async (token) => await this.#cache.hclear(DesktopInbox.#topic, DesktopInbox.#keyOf(userId, token))),
    );
  }

  async #all(key: string) {
    const entries = await this.#cache.hentries<cnst.DesktopMessage>(DesktopInbox.#topic, key);
    return entries.map(([, message]) => message);
  }

  async #drop(key: string, messageIds: string[]) {
    await Promise.all(
      [...new Set(messageIds)].map(async (messageId) => await this.#cache.hdelete(DesktopInbox.#topic, key, messageId)),
    );
  }
}
