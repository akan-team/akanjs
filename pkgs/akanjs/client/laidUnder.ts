import type { RouteOptions } from "./router";

/** The pages a deep link lays under the one it opens, bottom first, carried by the options of that one move. */
export class LaidUnder {
  static readonly #pages = new WeakMap<object, string[]>();

  static carry(options: RouteOptions | undefined, under: string[]): RouteOptions {
    const carried = { ...options };
    LaidUnder.#pages.set(carried, under);
    return carried;
  }

  static of(move: object | null | undefined): string[] {
    return LaidUnder.ofLink(move) ?? [];
  }

  /** `undefined` for a move no deep link made; a link may lay nothing. */
  static ofLink(move: object | null | undefined): string[] | undefined {
    return move ? LaidUnder.#pages.get(move) : undefined;
  }

  static keep(move: object, under: string[]) {
    LaidUnder.#pages.set(move, under);
  }
}
