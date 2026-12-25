import { fstatSync, statSync } from "node:fs";
import path from "node:path";
import { type App, CliError, runner } from "@akanjs/devkit/command";
import { DictionaryTexts } from "@akanjs/devkit/workspace/dictionaryTexts";
import { LocaleFiles } from "@akanjs/devkit/workspace/localeFiles";

export class LocaleRunner extends runner("locale") {
  async coverage(app: App) {
    const { i18n } = await app.getConfig();
    return (await LocaleRunner.#textsOf(app)).coverage(i18n.locales);
  }

  async missing(app: App, lang: string, { screens }: { screens: boolean }) {
    const { i18n } = await app.getConfig();
    if (!i18n.locales.includes(lang))
      throw new CliError(
        "usage",
        `i18n.locales in apps/${app.name}/akan.config.ts lists ${i18n.locales.join(", ")}: add "${lang}" there first`,
      );
    return (await LocaleRunner.#textsOf(app)).missing(lang, i18n.defaultLocale, { screens });
  }

  /** The language's own file, where this command's output goes there: the shell emptied it before the command began. */
  emptiedFile(app: App, lang: string): string | null {
    const file = statSync(path.join(app.cwdPath, LocaleFiles.pathOf(lang)), { throwIfNoEntry: false });
    const output = fstatSync(process.stdout.fd);
    return file && output.isFile() && file.ino === output.ino && file.dev === output.dev
      ? LocaleFiles.pathOf(lang)
      : null;
  }

  static async #textsOf(app: App) {
    const { localeTexts } = await app.scanSync({ refresh: true });
    const texts = await DictionaryTexts.read(app.cwdPath, app.workspace.workspaceRoot, localeTexts);
    if (!texts) throw new CliError("failed", `apps/${app.name} has no lib/dict.ts`);
    return texts;
  }
}
