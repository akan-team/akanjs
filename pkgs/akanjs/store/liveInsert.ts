/** @internal */
export type LiveSortableRow = { [key: string]: unknown };

/** @internal */
export interface LivePlacementProps {
  list: LiveSortableRow[];
  row: LiveSortableRow;
  page: number;
  limit: number;
  /** The rows the query matches; the server lists at most `MAX_PAGE_SIZE` of them for `limit: 0`. */
  count: number;
  /** Whether the list is pages `1..N` concatenated rather than one window. */
  cumulative: boolean;
  hasMore: boolean;
  sortKey: string;
  /** The sort keys the slice declared a subscriber may reproduce. */
  allowedSorts: string[];
  sorts: { [key: string]: { [path: string]: 1 | -1 } } | undefined;
}

// Null means refetch. Needs an allowlisted sort, page 1 (a later page's boundary would shift unseen), and every sorted
// field on the row (a missing one has no place).
/** @internal */
export const livePlacementIndex = ({
  list,
  row,
  page,
  limit,
  count,
  cumulative,
  hasMore,
  sortKey,
  allowedSorts,
  sorts,
}: LivePlacementProps): number | null => {
  if (page !== 1) return null;
  if (!allowedSorts.includes(sortKey)) return null;
  const sort = sorts?.[sortKey];
  if (!sort || !Object.keys(sort).length) return null;
  const paths = Object.entries(sort);
  if (paths.some(([path]) => comparableOf(row[path]) === undefined)) return null;
  let orderable = true;
  const index = list.findIndex((item) => {
    const order = compareRows(row, item, paths);
    orderable = order !== null;
    return order === null || order <= 0;
  });
  if (!orderable) return null;
  if (index !== -1) return index;
  // Past the rows in hand: a full paged window is followed by the next page, one that rows left by those to refill it,
  // a cumulative list by `hasMore` rows, a `limit: 0` list by the rows past the server's cap.
  if (cumulative) return hasMore ? null : list.length;
  const isShort = list.length < count;
  if (!limit) return isShort ? null : list.length;
  return list.length < limit && !(isShort && hasMore) ? list.length : null;
};

/** Whether the client knows the order the list is in: a sort `.live()` names, over fields the row carries. */
export const isLiveOrderKnown = ({ row, sortKey, allowedSorts, sorts }: LivePlacementProps) => {
  const paths = Object.keys(sorts?.[sortKey] ?? {});
  return (
    allowedSorts.includes(sortKey) && !!paths.length && paths.every((path) => comparableOf(row[path]) !== undefined)
  );
};

/** Whether an updated row may stand elsewhere now, in an order only the server knows; `held` is the row it replaces. */
export const mayLiveRowMove = (props: LivePlacementProps, held?: LiveSortableRow): boolean => {
  const { list, row, page } = props;
  const paths = movingPathsOf(props);
  if (!paths || isLiveOrderKnown(props)) return false;
  if (!held) return page === 1 && list.some((item) => (compareRows(row, item, paths) ?? -1) < 0);
  if (
    paths.some(
      ([path]) => comparableOf(row[path]) === undefined || comparableOf(row[path]) !== comparableOf(held[path]),
    )
  )
    return true;
  return !isBetweenNeighbours(list, held, row, paths);
};

export interface LiveMove {
  index: number;
  /** The row may belong past the rows in hand, where only a refetch can tell. */
  isPastTail: boolean;
}

/** Where a listed row goes once a value it is sorted by changed, counted without it; null leaves it where it stands. */
export const liveMoveOf = (props: LivePlacementProps, held: LiveSortableRow): LiveMove | null => {
  const { list, row, count, page, sortKey, allowedSorts } = props;
  const paths = movingPathsOf(props);
  if (!paths || page !== 1 || !allowedSorts.includes(sortKey)) return null;
  if (paths.some(([path]) => comparableOf(row[path]) === undefined)) return null;
  const isBetween = isBetweenNeighbours(list, held, row, paths);
  const isLast = list.at(-1) === held;
  const isSame = paths.every(([path]) => comparableOf(row[path]) === comparableOf(held[path]));
  if (isBetween && (isSame || !isLast)) return null;
  const rest = list.filter((item) => item !== held);
  const index = livePlacementIndex({ ...props, list: rest, count: count - 1 }) ?? rest.length;
  return { index, isPastTail: index === rest.length && count > list.length };
};

/** Whether a listed row stands at `index` as a read would bring it; past the `sure` ones the server may hold others. */
export const isLivePlaceSure = (props: LivePlacementProps, held: LiveSortableRow, index: number, sure: number) => {
  const { list, row, count, page, sortKey, allowedSorts, sorts } = props;
  if (page !== 1 || !allowedSorts.includes(sortKey)) return true;
  const wasSure = list.indexOf(held) < sure;
  const others = wasSure ? sure - 1 : sure;
  if (index < others || (others === list.length - 1 && count <= list.length)) return true;
  return wasSure && (compareRows(row, held, Object.entries(sorts?.[sortKey] ?? {})) ?? 1) <= 0;
};

/** Where a row of a later page lands once a change lifted it into the window; null for one that stays outside. */
export const liveLiftIndex = (props: LivePlacementProps): number | null => {
  if (!movingPathsOf(props)) return null;
  const index = livePlacementIndex(props);
  return index === null || index === props.list.length ? null : index;
};

//? The person's own change is in the list, at its old place, before its event comes: the neighbours tell, not the values.
const isBetweenNeighbours = (
  list: LiveSortableRow[],
  held: LiveSortableRow,
  row: LiveSortableRow,
  paths: [string, 1 | -1][],
) => {
  const at = list.indexOf(held);
  return [list[at - 1], row, list[at + 1]]
    .filter((item) => item !== undefined)
    .every((item, idx, near) => !idx || (compareRows(near[idx - 1], item, paths) ?? 1) < 0);
};

//? A creation time never changes, so no row of a list sorted by it alone has a new place to go to.
const movingPathsOf = ({ sorts, sortKey }: LivePlacementProps): [string, 1 | -1][] | null => {
  const paths = Object.entries(sorts?.[sortKey] ?? {});
  return paths.every(([path]) => path === "createdAt") ? null : paths;
};

// The order `QueryCompiler.orderBy` asks SQL for: NULL below every value, then `id` in the last key's direction.
const compareRows = (left: LiveSortableRow, right: LiveSortableRow, paths: [string, 1 | -1][]): number | null => {
  for (const [path, direction] of paths) {
    const order = compareValues(comparableOf(left[path]), comparableOf(right[path]));
    if (order !== 0) return order === null ? null : order * direction;
  }
  const order = compareValues(comparableOf(left.id), comparableOf(right.id));
  return order === null ? null : order * (paths.at(-1)?.[1] ?? -1);
};

const compareValues = (a: Comparable | undefined, b: Comparable | undefined): number | null => {
  if (a === undefined || b === undefined) return null;
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "string" && typeof b === "string") return compareText(a, b);
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
  return null;
};

// SQL compares text as UTF-8 bytes, which is code point order; `<` compares UTF-16 units, putting "😀" below "ｱ".
const compareText = (a: string, b: string) => {
  let idx = 0;
  while (idx < a.length && idx < b.length && a[idx] === b[idx]) idx += 1;
  return (a.codePointAt(idx) ?? -1) < (b.codePointAt(idx) ?? -1) ? -1 : 1;
};

type Comparable = number | string | null;

// Undefined when the value has no place in a SQL order. Dayjs dates go through `valueOf`: `<` on two objects compares
// their string forms.
const comparableOf = (value: unknown): Comparable | undefined => {
  if (value === null) return null;
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  const valued: unknown = (value as { valueOf?: () => unknown } | undefined)?.valueOf?.();
  if (typeof valued === "number" || typeof valued === "string") return valued;
  return undefined;
};
