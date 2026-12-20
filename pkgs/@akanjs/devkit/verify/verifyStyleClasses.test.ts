import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Linter } from "@akanjs/devkit/lint/linter";
import { daisyuiComponentClass } from "@akanjs/devkit/lint/plugin/rules/noDaisyuiLegacyClass";
import { writeText } from "@akanjs/devkit/test/testHelpers";
import { VerifyStyleClasses } from "./verifyStyleClasses";

const devkitDir = path.resolve(import.meta.dir, "..");
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const lintedApp = async (css: string, source: string) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "verify-style-"));
  roots.push(root);
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  await writeText(
    path.join(root, Linter.configFile),
    'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.base;\n',
  );
  await writeText(path.join(root, "apps/demo/page/styles.css"), css);
  await writeText(path.join(root, "apps/demo/ui/Stats.tsx"), source);
  const found = await Linter.run({ root, targets: ["apps/demo/ui/Stats.tsx"], typeAware: false });
  return { root, diagnostics: found.filter(({ category }) => category?.startsWith("akan/no-daisyui")) };
};

const linesOf = (diagnostics: { location?: { start?: { line?: number } }; severity: string }[]) =>
  diagnostics
    .map((diagnostic) => `${diagnostic.location?.start?.line}: ${diagnostic.severity}`)
    .sort((left, right) => left.localeCompare(right));

describe("VerifyStyleClasses", () => {
  test("matches a legacy component class by the rule's own pattern, variants included", () => {
    expect(["stat-value", "md:card-body", "!btn-primary"].map((token) => daisyuiComponentClass.test(token))).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      ["stat", "stat-values", "bg-base-100", "text-primary"].map((token) => daisyuiComponentClass.test(token)),
    ).toEqual([false, false, false, false]);
  });

  test("collects the classes a stylesheet defines, Tailwind utilities included and comments not", () => {
    const names = VerifyStyleClasses.classesDefinedIn(
      "/* .modal-box */ .grid > .stat-value:hover, .md\\:card-body { color: red; } @utility join-item { gap: 0; }",
    );

    expect([...names].sort((left, right) => left.localeCompare(right))).toEqual([
      "grid",
      "join-item",
      "md:card-body",
      "stat-value",
    ]);
  });

  test("drops a component-class warning the app's CSS defines, and keeps the undefined one and the colour slot", async () => {
    const { root, diagnostics } = await lintedApp(
      ".stat-value, .stat-title { font-weight: 700; }\n",
      [
        'export const Defined = () => <dt className="stat-title md:stat-value" />;',
        'export const Undefined = () => <dt className="stat-title stat-desc" />;',
        'export const ColourSlot = () => <dt className="stat-value bg-base-100" />;',
        'export const Korean = () => <dt title="가나다" className="stat-value" />;',
        "",
      ].join("\n"),
    );
    expect(linesOf(diagnostics)).toEqual(["1: warning", "2: warning", "3: error", "4: warning"]);

    const kept = await VerifyStyleClasses.dropDefined(root, diagnostics, ["apps/demo", "libs"]);

    expect(linesOf(kept)).toEqual(["2: warning", "3: error"]);
  });
});
