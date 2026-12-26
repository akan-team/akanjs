// A file of the person's own, looked up without waiting for a drive that does not answer (incoming, documents).

import { lstat, realpath, stat } from "node:fs/promises";

/** A drive that is gone answers after minutes, or never. */
export const ANSWERS_WITHIN_MS = 3000;

export interface FoundFile {
  path: string;
  size: number;
  changedAt: number;
}

export const lookUp = async (path: string): Promise<FoundFile | null> => {
  //? A link is judged by the file it leads to: a stranger's archive can hold a plan.board that leads to a private key.
  const real = (await lstat(path)).isSymbolicLink() ? await realpath(path) : path;
  const found = await stat(real);
  return found.isFile() ? { path: real, size: found.size, changedAt: found.mtimeMs } : null;
};

/** Looks a file up, at most once at a time for each path: null for one that is not there, or does not answer. */
export function createFinder(find = lookUp) {
  const asked = new Map<string, Promise<FoundFile | null>>();
  return async (path: string, withinMs = ANSWERS_WITHIN_MS): Promise<FoundFile | null> => {
    const answer = asked.get(path) ?? find(path).catch(() => null);
    asked.set(path, answer);
    void answer.then(() => asked.delete(path));
    let timer: Timer | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, withinMs, null);
    });
    return Promise.race([answer, late]).finally(() => clearTimeout(timer));
  };
}
