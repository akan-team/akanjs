import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGINS = join(import.meta.dir, "../../../plugins");

interface Manifest {
  id: string;
  android?: { class?: string; launched?: unknown } | null;
}

test("each built-in plugin that is told of the start of the process has what the Android shell calls", () => {
  const told = [...new Bun.Glob("*/native-plugin.json").scanSync({ cwd: PLUGINS })]
    .map((file) => JSON.parse(readFileSync(join(PLUGINS, file), "utf8")) as Manifest)
    .flatMap(({ id, android }) =>
      android?.launched ? [{ id, name: android.class ?? "", launched: android.launched }] : [],
    );
  const wrong = told.flatMap(({ id, name, launched }) => {
    if (launched !== true) return `${id}: "launched" is ${JSON.stringify(launched)}, and the shell reads true`;
    const source = readFileSync(join(PLUGINS, id, "android", `${name.split(".").at(-1)}.kt`), "utf8");
    if (/\n {4}companion object \{[^}]*\bfun launched\(app: Application\)/.test(source)) return [];
    return `${id}: ${name} has no companion function launched(app: Application)`;
  });
  expect(wrong).toEqual([]);
});
