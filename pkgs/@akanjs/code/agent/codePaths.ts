import { realpathSync } from "node:fs";
import path from "node:path";

export const realOrResolved = (absolute: string): string => {
  const rest: string[] = [];
  let head = path.resolve(absolute);
  for (;;) {
    try {
      return path.join(realpathSync(head), ...rest);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return path.resolve(absolute);
      rest.unshift(path.basename(head));
      head = parent;
    }
  }
};

export const expandBraces = (pattern: string): string[] => {
  const open = pattern.indexOf("{");
  const close = open >= 0 ? pattern.indexOf("}", open) : -1;
  if (close < 0) return [pattern];
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  return pattern
    .slice(open + 1, close)
    .split(",")
    .flatMap((part) => expandBraces(`${head}${part}${tail}`));
};
