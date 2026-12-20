import { existsSync } from "node:fs";
import path from "node:path";
import type { WorkspaceExecutor } from "../../executors";
import { FmtConfig } from "../../lint/fmtConfig";
import { FmtMigration } from "../../lint/fmtMigration";
import { Linter } from "../../lint/linter";
import { TypesBunFloor } from "../../workspace/typesBunFloor";
import type { AkanSysContext } from "../akanContext";
import { safeReadText } from "../safeRead";
import { type DoctorFindings, repairAction } from "./doctorFindings";

export class ConfigLeftoverCheck {
  static async run(workspace: WorkspaceExecutor, systems: AkanSysContext[], findings: DoctorFindings) {
    const sysPaths = systems.map((sys) => sys.path);
    for (const leftover of await ConfigLeftoverCheck.#leftovers(workspace, sysPaths))
      findings.push({ severity: "warning", code: "config-leftover", ...leftover });
    const root = workspace.workspaceRoot;
    const packageText = await safeReadText(path.join(root, "package.json"));
    if (packageText && ConfigLeftoverCheck.#typesBunBelow(packageText))
      findings.push({
        severity: "warning",
        code: "types-bun-old",
        path: "package.json",
        message: `package.json declares ${TypesBunFloor.name} below ${TypesBunFloor.range}, the Bun 1.5 types: a file importing @akanjs/devkit fails typecheck and the typed lint pass flags every \`await expect(...).rejects\`. Run \`akan update\`, which raises it.`,
      });
    const biome = FmtConfig.biomeConfigIn(root);
    const [first, ...rest] = [
      ...(biome && !Linter.isConfigured(root)
        ? [
            {
              severity: "warning" as const,
              code: "lint-config-missing",
              path: Linter.configFile,
              message: `No ${Linter.configFile} at the workspace root, so akan lint and akan verify refuse to run: lint moved from Biome to \`bun lint\`.`,
            },
          ]
        : []),
      ...(await ConfigLeftoverCheck.#biomeLeftovers(root, biome)).map((leftover) => ({
        severity: "warning" as const,
        code: "biome-leftover",
        ...leftover,
      })),
    ];
    if (first)
      findings.report(
        first,
        repairAction("lint", "akan repair lint", "Move the workspace off Biome, onto bun lint and bun fmt.", true),
      );
    for (const finding of rest) findings.push(finding);
    if (
      FmtConfig.isConfigured(root) &&
      existsSync(path.join(root, "node_modules")) &&
      !ConfigLeftoverCheck.#sortsClasses(root)
    )
      findings.push({
        severity: "warning",
        code: "format-class-order-off",
        path: FmtConfig.file,
        message: `tailwindcss or ${FmtConfig.settings.sortTailwindcss.stylesheet} is not installed, so \`bun fmt\` leaves or refuses class order: run \`bun install\`.`,
      });
  }

  static #sortsClasses(root: string) {
    return ["node_modules/tailwindcss", FmtConfig.settings.sortTailwindcss.stylesheet].every((file) =>
      existsSync(path.join(root, file)),
    );
  }

  static #typesBunBelow(text: string) {
    try {
      const { dependencies, devDependencies } = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
      return [dependencies, devDependencies].some((field) => TypesBunFloor.isBelow(field?.[TypesBunFloor.name]));
    } catch {
      return false;
    }
  }

  static async #biomeLeftovers(root: string, biome: string | null) {
    const leftovers: { path: string; message: string }[] = [];
    if (biome)
      leftovers.push({
        path: biome,
        message: `${biome} is still at the workspace root, so akan lint and akan verify refuse to run: formatting moved from Biome to \`bun fmt\`.`,
      });
    if ((await safeReadText(path.join(root, "package.json")))?.includes('"@biomejs/biome"'))
      leftovers.push({
        path: "package.json",
        message: "package.json still lists @biomejs/biome, which nothing in the workspace runs any more.",
      });
    if (/\bbiome\b/.test((await safeReadText(path.join(root, FmtMigration.hookFile))) ?? ""))
      leftovers.push({
        path: FmtMigration.hookFile,
        message: `${FmtMigration.hookFile} still runs Biome, which the workspace has no use for any more: the commit hook formats with \`bun fmt --staged\`.`,
      });
    return leftovers;
  }

  //? Older lib templates referenced a ./tsconfig.spec.json that nothing wrote, and the typed lint pass rejects the tsconfig.
  static async #missingReferences(root: string, tsconfigPath: string, text: string | null) {
    if (!text) return [];
    let references: unknown;
    try {
      references = (Bun.JSONC.parse(text) as { references?: unknown }).references;
    } catch {
      return [];
    }
    if (!Array.isArray(references)) return [];
    const missing = references
      .map((reference) => (reference as { path?: unknown } | null)?.path)
      .filter((target): target is string => typeof target === "string")
      .filter((target) => {
        const resolved = path.resolve(root, path.dirname(tsconfigPath), target);
        return !existsSync(resolved) && !existsSync(path.join(resolved, "tsconfig.json"));
      });
    return missing.map((target) => ({
      path: tsconfigPath,
      message: `${tsconfigPath} references ${target}, which does not exist, so the typed lint pass fails with "Invalid tsconfig": delete that entry from "references" (and the key when it is empty), or create the file.`,
    }));
  }

  //? Older templates wrote these for Next.js: nothing installs or reads them, and editors warn about the plugin.
  static async #leftovers(workspace: WorkspaceExecutor, sysPaths: string[]) {
    const leftovers: { path: string; message: string }[] = [];
    for (const sysPath of sysPaths) {
      const tsconfigPath = `${sysPath}/tsconfig.json`;
      const tsconfig = await safeReadText(path.join(workspace.workspaceRoot, tsconfigPath));
      if (tsconfig && (/"name"\s*:\s*"next"/.test(tsconfig) || tsconfig.includes(".next/types")))
        leftovers.push({
          path: tsconfigPath,
          message: `${tsconfigPath} still names the Next.js TS plugin or .next/types, which Akan never uses — delete the "next" plugin entry and the ".next/types/**/*.ts" include.`,
        });
      leftovers.push(
        ...(await ConfigLeftoverCheck.#missingReferences(workspace.workspaceRoot, tsconfigPath, tsconfig)),
      );
    }
    const bunfig = await safeReadText(path.join(workspace.workspaceRoot, "bunfig.toml"));
    if (bunfig?.includes("bun-plugin-tailwind"))
      leftovers.push({
        path: "bunfig.toml",
        message:
          "bunfig.toml still loads bun-plugin-tailwind, which is not installed and which Akan never uses (it compiles Tailwind itself) — delete the [serve.static] section, which Akan never reads.",
      });
    return leftovers;
  }
}
