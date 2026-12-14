import { describe, expect, test } from "bun:test";
import path from "node:path";

const packageDir = path.resolve(import.meta.dir, "..");
const patchModule = path.join(import.meta.dir, "primitiveRegistry.ts");
const transpilers = { ts: new Bun.Transpiler({ loader: "ts" }), tsx: new Bun.Transpiler({ loader: "tsx" }) };

const resolveSource = (specifier: string, fromDir: string): string | null => {
  if (!specifier.startsWith(".") && !specifier.startsWith("akanjs/")) return null;
  try {
    const resolved = Bun.resolveSync(specifier, fromDir);
    return resolved.startsWith(packageDir) && !resolved.includes(`${path.sep}node_modules${path.sep}`)
      ? resolved
      : null;
  } catch {
    return null;
  }
};

const staticGraphOf = async (entry: string) => {
  const reached = new Set<string>();
  const pending = [path.join(packageDir, entry)];
  for (let file = pending.pop(); file; file = pending.pop()) {
    if (reached.has(file) || !/\.tsx?$/.test(file)) continue;
    reached.add(file);
    for (const { kind, path: specifier } of transpilers[file.endsWith(".tsx") ? "tsx" : "ts"].scanImports(
      await Bun.file(file).text(),
    )) {
      if (kind !== "import-statement") continue;
      const target = resolveSource(specifier, path.dirname(file));
      if (target) pending.push(target);
    }
  }
  return reached;
};

describe("the String/Boolean/Date statics primitiveRegistry installs", () => {
  test.each(["server/index.ts", "server/worker/rscWorker.tsx", "webkit/bootCsr.tsx", "constant/index.ts"])(
    "%s loads them before its own code runs",
    async (entry) => {
      expect((await staticGraphOf(entry)).has(patchModule)).toBe(true);
    },
  );

  test.each(["server/console.ts", "webkit/bootReadsEntry.ts"])(
    "%s leaves them to the bundle it runs beside",
    async (entry) => {
      expect((await staticGraphOf(entry)).has(patchModule)).toBe(false);
    },
  );
});
