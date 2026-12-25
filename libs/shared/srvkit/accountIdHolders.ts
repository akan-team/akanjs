import { accountIdSpellingsOf, spellAccountId } from "@libs/shared/common";
import { isEmail } from "akanjs/common";
import { documentQueryHelper } from "akanjs/document";

import type { UserModel } from "../lib/user/user.document";

interface AccountIdHolder {
  id: string;
  accountId: string;
}

const stored = `"_doc" ->> 'accountId'`;

/** The accounts of one mailbox, whichever way its address was typed when they were made. */
export class AccountIdHolders {
  static readonly #signable: readonly string[] = ["active", "dormant", "restricted"];
  //? Ids stored before they had one spelling, with a capital past the first letter. Postgres takes a bare `<>` for one
  //? nearly every row meets and reads the table instead of the index on this condition.
  static readonly capitalInside = documentQueryHelper.raw(
    `CASE WHEN substr(${stored}, 2) <> lower(substr(${stored}, 2)) THEN 1 ELSE 0 END = 1`,
  );
  readonly #users: UserModel["User"];
  constructor(users: UserModel["User"]) {
    this.#users = users;
  }
  /** The id this mailbox's account is stored under. Of two accounts, the one typed; of none, what a new one stores. */
  async storedIdOf(accountId: string) {
    const ids = (await this.#list(accountId)).map((holder) => holder.accountId);
    const spelled = spellAccountId(accountId);
    return [accountId, spelled].find((id) => ids.includes(id)) ?? ids[0] ?? spelled;
  }
  async exists(accountId: string) {
    return !!(await this.#list(accountId)).length;
  }
  /** Whether the id is taken for `userId`, who may respell its own but not take it again as it is. */
  async isTakenFor(userId: string, accountId: string) {
    const holders = await this.#list(accountId);
    return holders.some((holder) => holder.id !== userId || holder.accountId === accountId);
  }
  //? Security: both lookups run even when the first finds the account, or the time taken would tell which ids exist.
  //? Status and removal are left to the code: asked for either, SQLite reads every member by that index instead.
  async #list(accountId: string): Promise<AccountIdHolder[]> {
    const q = documentQueryHelper;
    const spelled = spellAccountId(accountId);
    const sameLetters = q.raw(`lower(${stored}) = ?`, [spelled]);
    const projection = { accountId: true, status: true } as const;
    const [likely, others] = await Promise.all([
      this.#users.find({ accountId: q.oneOf(accountIdSpellingsOf(accountId)) }, projection),
      isEmail(spelled)
        ? this.#users.find(q.all(sameLetters, AccountIdHolders.capitalInside), projection, { withRemoved: true })
        : [],
    ]);
    return [...likely, ...others].flatMap(({ id, accountId: storedId, status, removedAt }) =>
      storedId && !removedAt && AccountIdHolders.#signable.includes(status) ? [{ id, accountId: storedId }] : [],
    );
  }
}
