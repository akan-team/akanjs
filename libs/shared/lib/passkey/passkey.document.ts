import { PasskeyVerifier, type StoredPasskey } from "@libs/shared/srvkit";
import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { dayjs, ID } from "akanjs/base";
import { by, documentQueryHelper as q, from, into, type SchemaOf } from "akanjs/document";

import * as cnst from "../cnst";

export interface PasskeyAttempt {
  act: "add" | "signin";
  challenge: string;
  userId: string | null;
  sessionId: string | null;
}

export class PasskeyFilter extends from(cnst.Passkey, (filter) => ({
  query: {
    ofUser: filter()
      .arg("userId", ID)
      .query((userId) => ({ user: userId })),
  },
  sort: {},
})) {}

export class Passkey extends by(cnst.Passkey) {}

export class PasskeyModel extends into(Passkey, PasskeyFilter, cnst.passkey, () => ({})) {
  static readonly maxPerUser = 10;
  static override _onSchema(schema: SchemaOf<PasskeyModel, Passkey>) {
    schema.index({ credentialId: 1 }, { name: "passkey_credentialId", unique: true });
    schema.index({ removedAt: 1, user: 1, createdAt: -1 }, { name: "passkey_user" });
  }
  // Only the hash of a ticket is kept, and the first answer takes the challenge out whatever comes of it.
  async openAttempt(attempt: PasskeyAttempt, expireAt = dayjs().add(PasskeyVerifier.attemptMinutes, "minute")) {
    const ticket = createOpaqueToken();
    await this.passkeyCache.set("passkeyAttempt", hashToken(ticket), { ...attempt }, { expireAt });
    return ticket;
  }
  async takeAttempt(ticket: string) {
    const attempt = await this.passkeyCache.getDel("passkeyAttempt", hashToken(ticket));
    return (attempt ?? null) as PasskeyAttempt | null;
  }
  async findStored(credentialId: string) {
    return (await this.Passkey.findOne({ credentialId }, PasskeyModel.storedFields)) as
      | (StoredPasskey & { id: string })
      | null;
  }
  async listStored(userId: string) {
    return (await this.Passkey.find({ user: userId }, PasskeyModel.storedFields).limit(
      PasskeyModel.maxPerUser,
    )) as StoredPasskey[];
  }
  private static readonly storedFields = { user: true, credentialId: true, publicKey: true, transports: true } as const;
  async wasEverAdded(credentialId: string) {
    return !!(await this.Passkey.findOne({ credentialId }, { user: true }, { withRemoved: true }));
  }
  // False when the count did not grow, which a synced passkey never lets it do: it says zero each time.
  async recordUse(id: string, counter: number, backedUp: boolean) {
    const { modifiedCount } = await this.Passkey.updateOne(
      { id, counter: counter ? q.lt(counter) : 0 },
      { counter, backedUp, lastUsedAt: dayjs() },
      { touch: false },
    );
    return !!modifiedCount;
  }
}
