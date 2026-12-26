/** @internal */
export const trimTrailingSlashes = (value: string) => {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
};

/** @internal */
export const trimSlashes = (value: string) => {
  let start = 0;
  while (start < value.length && value[start] === "/") start += 1;
  return trimTrailingSlashes(value.slice(start));
};
