import { type BaseObject, MAX_PAGE_SIZE } from "akanjs/constant";
import { LiveReads } from "../fetch/client/liveReads";

interface PushedOutRead<Row> {
  /** The rows on screen as the read began. */
  held: Row[];
  /** How many more rows the query matches than it did then. */
  grownBy: number;
  read: (skip: number, take: number) => Promise<Row[]>;
}

const mostReads = 2;

/** How many of the held rows stand past the end of `rows`, where new ones pushed them; one that left is none of them. */
const pushedOutOf = <Row extends BaseObject>(held: Row[], rows: Row[], grownBy: number) => {
  const ids = new Set(rows.map(({ id }) => id));
  const last = held.findLastIndex(({ id }) => ids.has(id));
  if (last === -1) return Math.max(grownBy, 0);
  const isEndHeld = held.some(({ id }) => id === rows.at(-1)?.id);
  return isEndHeld ? held.length - 1 - last : 0;
};

/**
 * The answer to a grown list read again, with the held rows behind it that new ones pushed out: without them the text
 * moves under the eyes of the person who reads there. They are left where one more answer could not hold them all, or
 * where it does not come: the first answer is shown then as it is.
 */
export const withPushedOut = async <Row extends BaseObject>(
  answer: Row[],
  { held, grownBy, read }: PushedOutRead<Row>,
): Promise<{ rows: Row[]; hasMore: boolean }> => {
  const asAnswered = { rows: answer, hasMore: true };
  let [rows, hasMore, asked, moved] = [answer, true, 0, 0];
  let out = pushedOutOf(held, rows, grownBy);
  for (let reads = 0; hasMore && out > 0; reads += 1) {
    // The row the two parts share shows whether the list moved in between, and the one past the last whether it goes on.
    const take = out + 2;
    asked += take;
    if (reads === mostReads || asked > MAX_PAGE_SIZE) return asAnswered;
    const next = await read(rows.length - 1 + moved, take).catch(() => []);
    const shared = next.findIndex(({ id }) => id === rows.at(-1)?.id);
    if (shared === -1) return asAnswered;
    moved += shared;
    rows = [...rows, ...next.slice(shared + 1)];
    hasMore = next.length === take;
    out = pushedOutOf(held, rows, 0);
  }
  const heldIds = new Set(held.map(({ id }) => id));
  const end = Math.max(rows.findLastIndex(({ id }) => heldIds.has(id)) + 1, answer.length);
  return { rows: LiveReads.carry(answer, rows.slice(0, end)), hasMore: hasMore || end < rows.length };
};
