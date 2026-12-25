import { getEnv } from "akanjs/base";

export class AccountSeat {
  static #heldBy: string | null = null;

  //? A native shell may still be storing this sign-in's refresh token, which a reload would cut off.
  static isAnother(accountId: string) {
    const before = AccountSeat.#heldBy;
    AccountSeat.#heldBy = accountId;
    return !!before && before !== accountId && getEnv().renderMode !== "csr";
  }
}
