import type { ArgInfo } from "./endpointInfo";

export class ArgItems {
  static readonly defaultMax = 10_000;

  static maxOf(arg: ArgInfo): number {
    return arg.option?.maxItems ?? ArgItems.defaultMax;
  }

  /** Whether a list argument carries more items than it takes, counted before any of them is parsed. */
  static isOver(arg: ArgInfo, value: unknown): boolean {
    if (!arg.arrDepth || !Array.isArray(value)) return false;
    return ArgItems.#left(value, arg.arrDepth, ArgItems.maxOf(arg)) < 0;
  }

  //? A nested list counts as an item too, so a list of empty lists is bounded as well.
  static #left(list: unknown[], arrDepth: number, max: number): number {
    let left = max - list.length;
    if (arrDepth === 1) return left;
    for (const item of list) {
      if (left < 0) return left;
      if (Array.isArray(item)) left = ArgItems.#left(item, arrDepth - 1, left);
    }
    return left;
  }
}
