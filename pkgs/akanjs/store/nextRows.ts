import { DataList } from "akanjs/base";
import type { BaseObject } from "akanjs/constant";
import { windowIn, withOwn } from "./applyLiveAction";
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
  const { cnst, requests, told } = list;
  const { passed } = requests;
  const answer = new DataList(next.filter(({ id }) => !(held.has(id) && passed.has(id))));
  const joined = new DataList([...held.values, ...answer.values]);
  if (!passed.size) return { rows: joined, isInDoubt: false };
  const window = { ...windowIn(state, list), cumulative: true, hasMore };
  const old = new Set<BaseObject>();
  let { values: rows } = joined;
  let isInDoubt = false;
  for (const event of passed.values()) {
    const { id, op, light, own } = event;
    if (held.has(id)) continue;
    const answered = answer.get(id);
    const row =
      op !== "leave" && light ? withOwn(new cnst.light().set(light) as unknown as BaseObject, event, answered) : null;
    if (answered && row && isLater(answered, row)) continue;
    const places = {
      ...window,
      list: rows.map(
        (shown) => (held.has(shown.id) && told.placed(shown.id)) || shown,
      ) as unknown[] as LiveSortableRow[],
      row: row as unknown as LiveSortableRow,
    };
    if (op !== "leave" && !(row && window.page === 1 && isLiveOrderKnown(places))) {
      isInDoubt ||= !!answered || (!!row && mayLiveRowMove(places));
      continue;
    }
    // It stands there till the others have their places: the last one answered tells how far the answer goes.
    if (answered) old.add(answered);
    const index = row ? livePlacementIndex(places) : null;
    if (!row || index === null) continue;
    rows = rows.toSpliced(index, 0, row);
    isInDoubt ||= !!own;
  }
  return { rows: new DataList(rows.filter((row) => !old.has(row))), isInDoubt };
};
