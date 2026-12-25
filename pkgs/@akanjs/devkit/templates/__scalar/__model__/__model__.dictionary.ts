import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../../fmtForm";

interface Dict {
  model: string;
  Model: string;
}
interface Options {
  languages?: readonly string[];
}

export default function getContent(
  scanInfo: AppInfo | LibInfo | null,
  dict: Dict,
  { languages = ["en", "ko"] }: Options = {},
) {
  const { Model, model } = dict;
  const texts = (en: string, ko: string) => FmtForm.texts(languages, en, ko);
  const field = FmtForm.list(texts("Field", "필드"));
  const description = FmtForm.list(texts("Field Description", "필드 설명"));
  return `import { scalarDictionary } from "akanjs/dictionary";

import type { ${Model} } from "./${model}.constant";

export const dictionary = scalarDictionary(${FmtForm.list(languages)})
${FmtForm.dictionaryOf(texts(Model, Model), texts(`${Model} description`, `${Model} 설명`))}
  .model<${Model}>((t) => ({
    field: t(${field}).desc(${description}),
  }));
`;
}
