import { type App, script } from "@akanjs/devkit/command";
import { logToStderr } from "@akanjs/devkit/util/logToStderr";
import { Logger } from "akanjs/common";
import type { TextCount } from "akanjs/dictionary/dictionaryTree";
import { LocaleRunner } from "./locale.runner";

export class LocaleScript extends script("locale", [LocaleRunner]) {
  async localeStatus(app: App) {
    const counted = ({ written, total }: TextCount) =>
      `${written.toLocaleString("en")} of ${total.toLocaleString("en")}`;
    for (const { locale, texts, api } of await this.localeRunner.coverage(app))
      Logger.rawLog(`${locale.padEnd(6)}${counted(texts)} texts · ${counted(api)} API descriptions`);
  }

  async exportLocale(app: App, lang: string, { screens }: { screens: boolean }) {
    const restoreLogs = logToStderr();
    try {
      const missing = await this.localeRunner.missing(app, lang, { screens });
      const emptied = this.localeRunner.emptiedFile(app, lang);
      if (emptied)
        app.logger.warn(
          `${emptied} was emptied to take this output. If it held texts, restore it and export to a file beside it.`,
        );
      await Bun.write(Bun.stdout, `${JSON.stringify(missing, null, 2)}\n`);
    } finally {
      restoreLogs();
    }
  }
}
