import { DEFAULT_AKAN_I18N } from "akanjs/common";
import type { App, Sys } from "../command";
import { dictionaryLanguagesOf } from "./dictionarySource";
import { NewName } from "./newName";

export const languagesOfNewDictionary = async (sys: Sys): Promise<readonly string[]> => {
  if (sys.type === "app") return (await (sys as App).getConfig()).i18n.locales;
  //? A lib's config names no locales; the dictionary it was created with is where its languages are set.
  const own = NewName.ownModuleOf(sys.name);
  const dictionary = `lib/_${own}/${own}.dictionary.ts`;
  return (await sys.exists(dictionary))
    ? dictionaryLanguagesOf(await sys.readFile(dictionary))
    : DEFAULT_AKAN_I18N.locales;
};
