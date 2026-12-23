import { stat } from "node:fs/promises";
import path from "node:path";

/** The files of a build's `public/` that `assets.webOnly` keeps out of the native apps. */
export class WebOnlyFiles {
  readonly #globs: { text: string; glob: Bun.Glob }[];
  readonly #matched = new Set<string>();

  constructor(globs: string[]) {
    this.#globs = globs.map((text) => ({ text, glob: new Bun.Glob(text) }));
  }

  /** Asked of a folder before what is in it, so a glob naming a folder keeps out all it holds. */
  holds(relPath: string): boolean {
    const webPath = relPath.split(path.sep).join("/");
    const matching = this.#globs.filter(({ glob }) => glob.match(webPath));
    for (const { text } of matching) this.#matched.add(text);
    return matching.length > 0;
  }

  //? Every lib's config is read, also of a lib this app mounts nothing of, whose globs have nothing to name here.
  async unmatchedIn(publicDir: string): Promise<string[]> {
    const unmatched = this.#globs.map(({ text }) => text).filter((text) => !this.#matched.has(text));
    const mounted = await Promise.all(
      unmatched.map(async (text) => {
        const lib = /^libs\/[^/]+(?=\/)/.exec(text)?.[0];
        return !lib || !!(await stat(path.join(publicDir, lib)).catch(() => null));
      }),
    );
    return unmatched.filter((_, idx) => mounted[idx]);
  }
}
