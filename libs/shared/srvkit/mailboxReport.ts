import { spellAccountId } from "@libs/shared/common";
import { migration } from "akanjs/server";

const pageSize = 500;
const dateOf = (at: unknown) => (typeof at === "number" ? new Date(at).toISOString() : null);

/**
 * A migration that only plans: it names the accounts one mailbox holds under two spellings, by member id and without
 * the address, since a plan is printed and kept. It has no `.apply()`, so it changes nothing.
 */
export const mailboxReport = () =>
  migration("Mailboxes that hold more than one account").plan(async ({ table }) => {
    const users = table("user");
    const memberIds = new Map<string, string[]>();
    const summary = { accounts: 0, inOldSpelling: 0, sharedMailboxes: 0 };
    let after: string | undefined;
    do {
      const rows = await users.find(
        { status: { $in: ["active", "dormant", "restricted"] }, accountId: { $ne: null } },
        { after, limit: pageSize, withRemoved: false },
      );
      for (const { id, _doc } of rows) {
        const accountId = String(_doc.accountId);
        const spelled = spellAccountId(accountId);
        memberIds.set(spelled, [...(memberIds.get(spelled) ?? []), id]);
        summary.accounts++;
        if (spelled !== accountId) summary.inOldSpelling++;
      }
      after = rows.length === pageSize ? rows.at(-1)?.id : undefined;
    } while (after);

    const items: { accounts: Record<string, unknown>[] }[] = [];
    for (const ids of memberIds.values()) {
      if (ids.length < 2) continue;
      const rows = (await Promise.all(ids.map((id) => users.get(id)))).filter((row) => row !== null);
      items.push({
        accounts: rows.map(({ id, createdAt, _doc: { status, verifies, lastLoginAt } }) => ({
          id,
          status,
          verifies,
          createdAt: dateOf(createdAt),
          lastLoginAt: dateOf(lastLoginAt),
        })),
      });
    }
    summary.sharedMailboxes = items.length;
    return { summary, items };
  });
