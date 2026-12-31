/** @internal */
export class MissingPackage {
  static readonly #named =
    /(?:Could not resolve: "|Cannot find (?:package|module) ')((?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*)(?=["'/])/gi;
  static readonly #aliases = ["@apps/", "@libs/"];

  /** The packages a failed build or boot could not find, by the words Bun says it with. */
  static namesIn(message: string): string[] {
    const names = [...message.matchAll(MissingPackage.#named)].flatMap(([, name]) => (name ? [name] : []));
    return [...new Set(names)].filter((name) => !MissingPackage.#aliases.some((alias) => name.startsWith(alias)));
  }
}
