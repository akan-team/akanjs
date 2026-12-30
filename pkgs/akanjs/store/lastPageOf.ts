/** `limit: 0` lists every row on one page. */
export const lastPageOf = (count: number, limit: number) =>
  limit > 0 ? Math.max(Math.floor((count - 1) / limit) + 1, 1) : 1;
