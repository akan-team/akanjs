import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const NATIVE = resolve(import.meta.dir, "..");
const AKANJS = resolve(NATIVE, "../../akanjs");

export const SHIM_SCRIPT = "bun pkgs/@akanjs/native/scripts/akanjs-shims.ts";

const SUBPATH = "./client/native";

interface ExportTarget {
  import: string;
  types: string;
  default: string;
}

export interface ShimPlan {
  shims: Record<string, string>;
  packageJson: string;
}

export interface ShimDrift {
  stale: string[];
  extra: string[];
}

export const pagePluginIds = (pluginsDir = join(NATIVE, "plugins")): string[] =>
  readdirSync(pluginsDir)
    .filter(
      (dir) =>
        existsSync(join(pluginsDir, dir, "native-plugin.json")) && existsSync(join(pluginsDir, dir, "src", "index.ts")),
    )
    .map((dir) => {
      const { id } = JSON.parse(readFileSync(join(pluginsDir, dir, "native-plugin.json"), "utf8")) as { id: string };
      if (id !== dir) throw new Error(`plugins/${dir}/native-plugin.json names the id "${id}"`);
      return id;
    })
    .sort();

const target = (file: string): ExportTarget => ({ import: file, types: file, default: file });

export const withPluginExports = (
  exports: Record<string, unknown>,
  ids: readonly string[],
): Record<string, unknown> => {
  const kept = Object.entries(exports).filter(([subpath]) => !subpath.startsWith(`${SUBPATH}/`));
  const at = kept.findIndex(([subpath]) => subpath === SUBPATH);
  if (at < 0) throw new Error(`akanjs's package.json exports hold no "${SUBPATH}" to list the plugins after`);
  const plugins = ids.map((id): [string, unknown] => [`${SUBPATH}/${id}`, target(`${SUBPATH}/${id}.ts`)]);
  return Object.fromEntries([...kept.slice(0, at + 1), ...plugins, ...kept.slice(at + 1)]);
};

export const planShims = (akanjsDir = AKANJS, ids = pagePluginIds()): ShimPlan => {
  const pkg = JSON.parse(readFileSync(join(akanjsDir, "package.json"), "utf8")) as { exports: Record<string, unknown> };
  return {
    shims: Object.fromEntries(ids.map((id) => [`${id}.ts`, `export * from "@akanjs/native/plugins/${id}";\n`])),
    packageJson: `${JSON.stringify({ ...pkg, exports: withPluginExports(pkg.exports, ids) }, null, 2)}\n`,
  };
};

export const shimDrift = (akanjsDir = AKANJS, plan = planShims(akanjsDir)): ShimDrift => {
  const dir = join(akanjsDir, "client", "native");
  const onDisk = readdirSync(dir);
  const stale = Object.entries(plan.shims)
    .filter(([file, text]) => !onDisk.includes(file) || readFileSync(join(dir, file), "utf8") !== text)
    .map(([file]) => `client/native/${file}`);
  if (readFileSync(join(akanjsDir, "package.json"), "utf8") !== plan.packageJson) stale.push("package.json");
  return { stale, extra: onDisk.filter((file) => !(file in plan.shims)).map((file) => `client/native/${file}`) };
};

export const writeShims = (akanjsDir = AKANJS, plan = planShims(akanjsDir)): void => {
  const dir = join(akanjsDir, "client", "native");
  for (const file of readdirSync(dir)) if (!(file in plan.shims)) rmSync(join(dir, file));
  for (const [file, text] of Object.entries(plan.shims)) writeFileSync(join(dir, file), text);
  writeFileSync(join(akanjsDir, "package.json"), plan.packageJson);
};

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const { stale, extra } = shimDrift();
    for (const file of stale) console.error(`stale: pkgs/akanjs/${file}`);
    for (const file of extra) console.error(`no plugin behind: pkgs/akanjs/${file}`);
    if (stale.length + extra.length > 0) {
      console.error(`run: ${SHIM_SCRIPT}`);
      process.exit(1);
    }
  } else writeShims();
}
