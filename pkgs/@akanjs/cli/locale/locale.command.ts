import { App, command } from "@akanjs/devkit/command";
import { LocaleScript } from "./locale.script";

export class LocaleCommand extends command("locale", [LocaleScript], ({ public: target }) => ({
  localeStatus: target({ desc: "Count the texts each language of an app has" })
    .with(App)
    .exec(async function (app) {
      await this.localeScript.localeStatus(app);
    }),
  exportLocale: target({
    desc: "Print the texts a language of an app lacks as JSON, to translate and merge into lib/__locale/<lang>.json",
    stdio: true,
    protocol: true,
  })
    .with(App)
    .option("lang", String, { desc: "the language, as i18n.locales names it" })
    .option("screens", Boolean, { desc: "leave out what describes the API", default: false })
    .exec(async function (app, lang, screens) {
      await this.localeScript.exportLocale(app, lang, { screens });
    }),
})) {}
