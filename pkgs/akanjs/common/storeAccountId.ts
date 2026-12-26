/**
 * The App Store keeps a purchase's account as a UUID only. An `ID`'s 24 hexadecimal characters go into one of version 8,
 * which RFC 9562 leaves to the app, and come back out of it. Any other text passes through as it is.
 */
export class StoreAccountId {
  static readonly #id = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{3})([0-9a-f]{3})([0-9a-f]{6})$/i;
  static readonly #uuid = /^([0-9a-f]{8})-([0-9a-f]{4})-8([0-9a-f]{3})-8([0-9a-f]{3})-([0-9a-f]{6})000000$/;

  static toUuid(accountId: string) {
    return accountId.replace(StoreAccountId.#id, "$1-$2-8$3-8$4-$5000000");
  }
  static fromUuid(uuid: string) {
    return uuid.toLowerCase().replace(StoreAccountId.#uuid, "$1$2$3$4$5");
  }
}
