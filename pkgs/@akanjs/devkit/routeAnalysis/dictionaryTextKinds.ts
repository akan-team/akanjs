import type { DictionaryTextKind } from "akanjs/client/dictionaryTextGroup";

//* The names `dictionaryTextGroupOf` gives: `user` for a module's labels, `user#error`, `user#desc`.
export class DictionaryTextKinds {
  static readonly all: readonly DictionaryTextKind[] = ["error", "desc"];

  //? In a route's groups, every module's labels; `*#error` and `*#desc` name every module's errors and descriptions.
  static readonly everyModule = "*";

  static expand(groups: readonly string[], known: readonly string[]): string[] {
    const { everyModule, moduleOf } = DictionaryTextKinds;
    return groups.flatMap((group) => {
      if (moduleOf(group) !== everyModule) return [group];
      const kind = group.slice(everyModule.length);
      return known.filter((name) => (kind ? name.endsWith(kind) : DictionaryTextKinds.isLabels(name)));
    });
  }

  static named(module: string, kind: DictionaryTextKind): string {
    return `${module}#${kind}`;
  }

  static moduleOf(group: string): string {
    return group.split("#", 1)[0] ?? group;
  }

  static isOf(group: string, kind: DictionaryTextKind): boolean {
    return group.endsWith(`#${kind}`);
  }

  static isLabels(group: string): boolean {
    return !group.includes("#");
  }
}
