import { ClientRuntimeError } from "./clientRuntimeError";
import { isNativeShell } from "./nativeShell";

/** A file a chunk opens late, or one it needs, by its importmap name where it has one, and the rows of what it needs. */
export type LateFileRow = [file: string, ...needs: number[]];

declare global {
  /** What `akan build` writes in place of `import(file)`: `chunk` is the `import.meta` of the file that opens it. */
  var __AKAN_LATE__: typeof importLate | undefined;
}

const asked = new Map<string, Promise<void>>();

export const isAskedFor = (href: string): boolean => asked.has(href);

//? A link can fail where the file is there: Firefox answers each later link of an address with the first one's failure,
//? and a policy that lists scripts by nonce alone refuses links but no `import()`. Read to its end, as Chromium has the
//? next request of an address wait for a body nobody reads.
const isServed = async (href: string): Promise<boolean> => {
  try {
    const answer = await fetch(href);
    if (!answer.ok || !answer.headers.get("content-type")?.includes("javascript")) return false;
    await answer.blob();
    return true;
  } catch {
    return false;
  }
};

const ask = (href: string): Promise<void> => {
  const known = asked.get(href);
  if (known) return known;
  const link = document.createElement("link");
  const answer = new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = async () => {
      link.remove();
      if (await isServed(href)) return resolve();
      asked.delete(href);
      reject(new ClientRuntimeError("scriptNotLoaded", `Failed to fetch dynamically imported module: ${href}`));
    };
  });
  asked.set(href, answer);
  link.rel = "modulepreload";
  link.crossOrigin = "";
  const nonce = document.querySelector<HTMLMetaElement>("meta[property=csp-nonce]")?.nonce;
  if (nonce) link.nonce = nonce;
  link.href = href;
  document.head.append(link);
  return answer;
};

type ChunkMeta = Pick<ImportMeta, "url"> & Partial<Pick<ImportMeta, "resolve">>;

//? Chromium before 105 resolves no name here, and none resolves one the importmap lacks: the `import()` has its own word
//? on such a file.
const hrefOf = (file: string, chunk: ChunkMeta): string | undefined => {
  if (file.startsWith(".")) return new URL(file, chunk.url).href;
  try {
    return chunk.resolve?.(file);
  } catch {
    return undefined;
  }
};

//? WebKit, and Firefox in 128, keep a module an `import()` failed to fetch, or one it imports, as failed until the
//? document ends, so the `import()` waits until every file is there. A shell's files lie beside its page.
const importLate = async <Module>(
  chunk: ChunkMeta,
  rows: readonly LateFileRow[],
  file: string,
  load: () => Promise<Module>,
): Promise<Module> => {
  if (!isNativeShell() && document.createElement("link").relList.supports("modulepreload")) {
    const [, ...needs] = rows.find(([late]) => late === file) ?? [];
    const files = [file, ...needs.map((index) => rows[index][0])];
    await Promise.all(files.map((needed) => hrefOf(needed, chunk)).map((href) => href && ask(href)));
  }
  return await load();
};

export const serveLateFiles = (): void => {
  globalThis.__AKAN_LATE__ = importLate;
};
