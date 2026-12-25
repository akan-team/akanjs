//* A call by its service and endpoint alone: what follows them is an argument, and an argument can be a file's name.
export class CallName {
  static readonly #roots: readonly string[] = ["api", "__rsc"];
  static readonly #plain = /^[A-Za-z_][\w-]{0,39}$/;

  //? Every visitor loads the fault watch, and the build may join a small file it shares with other pages, as `urlOf` is, to one that brings a store.
  static urlOf(text: string, base: string) {
    try {
      return new URL(text, base);
    } catch {
      return null;
    }
  }

  static of(url: string) {
    const segments = (CallName.urlOf(url, "http://localhost")?.pathname ?? "").split("/").filter(Boolean);
    const at = segments.findIndex((segment) => CallName.#roots.includes(segment));
    if (at < 0) return "";
    const known = segments.slice(at, at + 3).map((segment) => (CallName.#plain.test(segment) ? segment : ":id"));
    return `/${known.join("/")}`;
  }
}
