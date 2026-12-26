import path from "node:path";
import type { App } from "../command";
import { rawPaletteClass } from "../lint/plugin/colorClass";
import { daisyuiColorSlot } from "../lint/plugin/rules/noDaisyuiColorSlot";
import { daisyuiComponentClass } from "../lint/plugin/rules/noDaisyuiLegacyClass";
import type { VerifyDiagnostic } from "./verifyDiagnostics";
import { VerifyStyleClasses } from "./verifyStyleClasses";
import { WrittenClasses } from "./writtenClasses";

//* Tailwind says nothing of a class it makes nothing of, so a misspelled token or size only looks wrong on the page.
export class VerifyDeadClasses {
  static readonly code = "akan.style.no-css";

  /** `files` are paths from the workspace root; none names every component of the app. */
  static async found(app: App, files: string[]): Promise<VerifyDiagnostic[]> {
    const root = app.workspace.workspaceRoot;
    const appDir = path.relative(root, app.cwdPath).replaceAll("\\", "/");
    const read = files.length ? files.filter((file) => file.endsWith(".tsx")) : VerifyDeadClasses.#componentsOf(app);
    const texts = await Promise.all(
      read.map(async (file) => ({
        file,
        text: await Bun.file(path.join(root, file))
          .text()
          .catch(() => ""),
      })),
    );
    const written = texts.flatMap(({ file, text }) =>
      WrittenClasses.of(file, text)
        .filter(({ name }) => name.includes("-") && !VerifyDeadClasses.#isLinted(name))
        .map((entry) => ({ ...entry, file, text })),
    );
    if (!written.length) return [];
    const { CssCompiler } = await import("../frontendBuild/cssCompiler");
    const designs = await new CssCompiler(app).designs();
    if (!designs.length) return [];
    const names = [...new Set(written.map(({ name }) => name))];
    const rules = designs.map((design) => design.candidatesToCss(names));
    const dead = new Set(
      names.filter(
        (name, index) =>
          rules.every((css) => css[index] === null) && designs.some((design) => design.parseCandidate(name).length > 0),
      ),
    );
    if (!dead.size) return [];
    const defined = await VerifyStyleClasses.definedClasses(root, [appDir, "libs"]);
    return written.flatMap(({ name, file, line, col, text }) => {
      const className = VerifyStyleClasses.classNameOf(name);
      if (!dead.has(name) || defined.has(className) || text.includes(`.${className}`)) return [];
      return [
        {
          step: "build" as const,
          file,
          line,
          col,
          code: VerifyDeadClasses.code,
          severity: "warning" as const,
          message: `"${name}" reads as a Tailwind class, but ${appDir} makes no CSS of it`,
          fix: "correct the name, declare its token in page/styles.css, or drop it",
        },
      ];
    });
  }

  static #isLinted(name: string) {
    return [rawPaletteClass, daisyuiColorSlot, daisyuiComponentClass].some((refused) => refused.test(name));
  }

  static #componentsOf(app: App): string[] {
    const { workspaceRoot } = app.workspace;
    return [...new Bun.Glob("{common,lib,page,ui,webkit}/**/*.tsx").scanSync({ cwd: app.cwdPath })]
      .map((file) => path.relative(workspaceRoot, path.join(app.cwdPath, file)).replaceAll("\\", "/"))
      .sort((left, right) => left.localeCompare(right));
  }
}
