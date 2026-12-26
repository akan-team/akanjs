import path from "node:path";

const appRoot = path.resolve(import.meta.dir, "..");
const runtimeRoot = path.resolve(appRoot, "../../pkgs/akanjs");
const internalFile = path.join(import.meta.dir, "docsEnvInternal.json");

export class CheckDocsEnv {
  static readonly runtimeDirs = ["server", "service", "signal"];

  //* A name in quotes or behind a dot, as `process.env.X` and `envPositiveNumber("X")` read it; `__AKAN_X__` is a global.
  static namesReadIn(text: string): string[] {
    return [...text.matchAll(/["'`.](AKAN_[A-Z0-9_]*[A-Z0-9])(?![\w])/g)].map((match) => match[1] ?? "");
  }

  //* `…_TTL` in a table stands for each name written on that page with this ending.
  static namesWrittenIn(text: string): string[] {
    const names = [...text.matchAll(/(?<!\w)AKAN_[A-Z0-9_]*[A-Z0-9](?!\w)/g)].map((match) => match[0]);
    const endings = [...text.matchAll(/…(_[A-Z0-9_]*[A-Z0-9])(?!\w)/g)].map((match) => match[1] ?? "");
    return [...names, ...endings.flatMap((ending) => names.map((name) => name + ending))];
  }

  static async readRuntime(): Promise<Map<string, string>> {
    const readers = new Map<string, string>();
    for (const dir of CheckDocsEnv.runtimeDirs)
      for await (const file of new Bun.Glob(`${dir}/**/*.{ts,tsx}`).scan({ cwd: runtimeRoot })) {
        if (/\.(test|fixture|instance|bench)\.tsx?$/.test(file)) continue;
        for (const name of CheckDocsEnv.namesReadIn(await Bun.file(path.join(runtimeRoot, file)).text()))
          if (!readers.has(name)) readers.set(name, file);
      }
    return readers;
  }

  static async readDocs(): Promise<Set<string>> {
    const names = new Set<string>();
    for await (const file of new Bun.Glob("page/(docs)/**/*.tsx").scan({ cwd: appRoot }))
      for (const name of CheckDocsEnv.namesWrittenIn(await Bun.file(path.join(appRoot, file)).text())) names.add(name);
    return names;
  }

  static async run() {
    const [readers, documented, internal] = await Promise.all([
      CheckDocsEnv.readRuntime(),
      CheckDocsEnv.readDocs(),
      Bun.file(internalFile).json() as Promise<Record<string, string>>,
    ]);
    const missing = [...readers].filter(([name]) => !documented.has(name) && !(name in internal));
    const stale = Object.keys(internal).filter((name) => !readers.has(name) || documented.has(name));
    for (const [name, file] of missing.sort())
      console.info(`${name}  read in pkgs/akanjs/${file}, in no docs page and not in docsEnvInternal.json`);
    for (const name of stale)
      console.info(
        `${name}  in docsEnvInternal.json, but ${readers.has(name) ? "a docs page names it" : "nothing reads it"}`,
      );
    console.info(
      `\n${readers.size} variables, ${[...readers.keys()].filter((name) => documented.has(name)).length} documented, ${Object.keys(internal).length} internal, ${missing.length} missing, ${stale.length} stale`,
    );
    if (missing.length || stale.length) process.exit(1);
  }
}

if (import.meta.main) await CheckDocsEnv.run();
