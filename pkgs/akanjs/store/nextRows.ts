import { DataList } from "akanjs/base";
import type { BaseObject } from "akanjs/constant";
import { rowToldBy, windowFor } from "./applyLiveAction";
import { isLiveOrderKnown, livePlacementIndex, type LiveSortableRow, mayLiveRowMove } from "./liveInsert";
import { isLater } from "./rowChanges";
import type { SliceListContext } from "./sliceListActions";

interface NextRows {
  held: DataList<BaseObject>;
  next: BaseObject[];
  hasMore: boolean;
}

/**
 * The rows on screen and the next ones after them, as events told of them since those were asked for. `isInDoubt` where
 * only another read can tell, as of a row whose place the page does not know.
 */
export const withNextRows = (
  list: SliceListContext,
  state: { [key: string]: unknown },
  { held, next, hasMore }: NextRows,
) => {
  const { requests, told } = list;
  const { passed } = requests;
  const answer = new DataList(next.filter(({ id }) => !(held.has(id) && passed.has(id))));
  const joined = new DataList([...held.values, ...answer.values]);
  if (!passed.size) return { rows: joined, isInDoubt: false };
  const old = new Set<BaseObject>();
  let { values: rows } = joined;
  let isInDoubt = false;
  for (const event of passed.values()) {
    const { id, op, own } = event;
    if (held.has(id)) continue;
    const answered = answer.get(id);
    const row = op === "leave" ? null : rowToldBy(event, list, answered);
    if (answered && row && isLater(answered, row)) continue;
    const placed = rows.map((shown) => (held.has(shown.id) && told.placed(shown.id)) || shown);
    const places = row && {
      ...windowFor(row, state, list),
      cumulative: true,
      hasMore,
      list: placed as unknown[] as LiveSortableRow[],
    };
    if (op !== "leave" && !(places?.page === 1 && isLiveOrderKnown(places))) {
      isInDoubt ||= !!answered || (!!places && mayLiveRowMove(places));
      continue;
    }
    // It stands there till the others have their places: the last one answered tells how far the answer goes.
    if (answered) old.add(answered);
    const index = places && livePlacementIndex(places);
    if (!row || index === null) continue;
    rows = rows.toSpliced(index, 0, row);
    isInDoubt ||= !!own;
  }
  return { rows: new DataList(rows.filter((row) => !old.has(row))), isInDoubt };
};
