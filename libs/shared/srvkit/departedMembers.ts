import { type Dayjs, dayjs, FIELD_META } from "akanjs/base";
import { documentQueryHelper } from "akanjs/document";

import * as cnst from "../lib/cnst";
import { Err } from "../lib/dict";
import type { UserModel } from "../lib/user/user.document";

export interface LeaveOptions {
  // Days after which a removed member's row is deleted. Setting it also empties, within the hour, what the row says of who
  // the member was, and deletes their profile pictures; that reaches the members who left before it was set. Unset keeps all.
  purgeAfterDays?: number;
}

export interface LeavePolicy {
  purgeAfterDays: number | null;
}

interface DepartedMember {
  id: string;
  image?: string | null;
  images: string[];
  appleRefreshToken?: string | null;
}

interface DepartureHooks {
  /** Answers false for a picture that is not the member's own upload, which stays. */
  erasePicture: (fileId: string, userId: string) => Promise<boolean>;
  revokeApple: (userId: string, appleRefreshToken: string) => Promise<void>;
}

interface EmptiedRun {
  emptiedNum: number;
  failures: { userId: string; error: unknown }[];
  /** Pictures left in place, as no record says the member uploaded them. */
  keptPictures: string[];
}

/** The rows of removed members. Each step may run again, so the next run finishes what one before it could not. */
export class DepartedMembers {
  static readonly #batchSize = 100;
  //? These say what happened rather than who it was, and go with the row; the Apple token is what a revocation still needs.
  static readonly #keptUntilPurge: readonly string[] = [
    "agreePolicies",
    "restrictInfo",
    "leaveInfo",
    "appleRefreshToken",
    "emptiedAt",
  ];
  readonly #users: UserModel["User"];
  readonly #maxPerRun: number;
  constructor(users: UserModel["User"], { maxPerRun = 1000 }: { maxPerRun?: number } = {}) {
    this.#users = users;
    this.#maxPerRun = maxPerRun;
  }
  static policyOf({ purgeAfterDays }: LeaveOptions = {}): LeavePolicy {
    if (purgeAfterDays === undefined) return { purgeAfterDays: null };
    if (!Number.isFinite(purgeAfterDays) || purgeAfterDays < 0)
      throw new Err("user.error.invalidPurgeAfterDays", { days: String(purgeAfterDays) });
    return { purgeAfterDays };
  }
  // The secret fields an app added to its user are among them.
  static get emptiedFields() {
    return Object.entries(cnst.User[FIELD_META])
      .filter(([key, field]) => field.fieldType === "secret" && !DepartedMembers.#keptUntilPurge.includes(key))
      .map(([key]) => key);
  }
  async empty(hooks: DepartureHooks): Promise<EmptiedRun> {
    const run: EmptiedRun = { emptiedNum: 0, failures: [], keptPictures: [] };
    for await (const members of this.#unemptied().batches(DepartedMembers.#batchSize))
      for (const member of members as DepartedMember[])
        try {
          run.keptPictures.push(...(await this.#emptyOne(member, hooks)));
          run.emptiedNum++;
        } catch (error) {
          run.failures.push({ userId: member.id, error });
        }
    return run;
  }
  //? A row not yet emptied stays: with it would go the only trace of the pictures it names.
  async purgeRemovedBefore(at: Dayjs) {
    const q = documentQueryHelper;
    return await this.#users.purgeMany(q.all({ removedAt: q.lt(at.toDate()) }, q.not(q.empty("emptiedAt"))));
  }
  //? Each try writes the row, so the ones no storage lets finish go to the back instead of filling every run.
  //? A bound on `removedAt` and not `exists`, for which SQLite reads the whole table.
  #unemptied() {
    const q = documentQueryHelper;
    return this.#users
      .find(
        q.all({ removedAt: q.lte(dayjs().toDate()) }, q.empty("emptiedAt")),
        { image: true, images: true, appleRefreshToken: true },
        { withRemoved: true },
      )
      .sort({ updatedAt: 1 })
      .limit(this.#maxPerRun);
  }
  async #emptyOne({ id, image, images, appleRefreshToken }: DepartedMember, hooks: DepartureHooks) {
    const removedToo = { withRemoved: true } as const;
    await this.#users.updateById(
      id,
      ({ unset }) => ({
        ...Object.fromEntries(DepartedMembers.emptiedFields.map((key) => [key, unset()])),
        nickname: "",
      }),
      removedToo,
    );
    if (appleRefreshToken) await hooks.revokeApple(id, appleRefreshToken);
    const kept: string[] = [];
    for (const fileId of new Set([...(image ? [image] : []), ...images]))
      if (!(await hooks.erasePicture(fileId, id))) kept.push(fileId);
    await this.#users.updateById(id, ({ unset }) => ({ image: unset(), images: [], emptiedAt: dayjs() }), removedToo);
    return kept;
  }
}
