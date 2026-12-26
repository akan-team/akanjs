import type { AppInfo, LibInfo } from "akanjs";

//? What the framework's own dictionaries are written in. An app in another language may lack any of their texts, so it
//? is told which one to fill; one in these keeps the generated file it had.
const frameworkLocales = ["en", "ko"];

const capitalize = (str: string) => str.charAt(0).toUpperCase() + str.slice(1);
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { [key: string]: string } = {}) {
  if (!scanInfo) return null;
  const databaseModules = scanInfo.getDatabaseModules();
  const scalarModules = scanInfo.getScalarModules();
  const serviceModules = [...scanInfo.service.entries()]
    .filter(([_, files]) => files.has("dictionary"))
    .map(([module]) => module);
  const signaledServiceModules = new Set(
    serviceModules.filter((module) => scanInfo.service.get(module)?.has("signal")),
  );
  const libs = scanInfo.getLibs();
  const { localeTexts, defaultLocale } =
    scanInfo.type === "app" ? scanInfo : { localeTexts: {}, defaultLocale: undefined };
  const locales = Object.keys(localeTexts);
  const isFilled = !!defaultLocale && (!!locales.length || !frameworkLocales.includes(defaultLocale));
  const options = [
    ...(locales.length
      ? [`texts: { ${locales.map((locale, idx) => `${JSON.stringify(locale)}: locale${idx}`).join(", ")} }`]
      : []),
    ...(isFilled ? [`defaultLocale: ${JSON.stringify(defaultLocale)}`] : []),
  ];
  const dictionaryImports = [
    "makeDictionary",
    "makeTrans",
    ...(scalarModules.length ? ["registerScalarTrans"] : []),
    ...(serviceModules.length ? ["registerServiceTrans"] : []),
    ...(databaseModules.length ? ["registerModelTrans"] : []),
    ...(libs.length ? [] : ["dictionary as base"]),
  ];
  return `
import { ${dictionaryImports.join(", ")} } from "akanjs/dictionary";
${libs.length ? libs.map((lib) => `import { dictionary as ${lib} } from "@libs/${lib}/lib/dict";`).join("\n") : ""}${locales.map((locale, idx) => `\nimport locale${idx} from "./__locale/${locale}.json";`).join("")}

${databaseModules.map((module) => `import * as ${module} from "./${module}/${module}.dictionary";`).join("\n")}
${serviceModules.map((module) => `import * as ${module} from "./_${module}/${module}.dictionary";`).join("\n")}
${scalarModules.map((module) => `import * as ${module} from "./__scalar/${module}/${module}.dictionary";`).join("\n")}

${databaseModules.map((module) => `export * as ${module} from "./${module}/${module}.dictionary";`).join("\n")}
${serviceModules.map((module) => `export * as ${module} from "./_${module}/${module}.dictionary";`).join("\n")}
${scalarModules.map((module) => `export * as ${module} from "./__scalar/${module}/${module}.dictionary";`).join("\n")}

${databaseModules.map((module) => `import type * as ${module}Cnst from "./${module}/${module}.constant";`).join("\n")}
${scalarModules.map((module) => `import type * as ${module}Cnst from "./__scalar/${module}/${module}.constant";`).join("\n")}

${databaseModules.map((module) => `import type * as ${module}Doc from "./${module}/${module}.document";`).join("\n")}

${databaseModules.map((module) => `import type * as ${module}Sig from "./${module}/${module}.signal";`).join("\n")}
${[...signaledServiceModules].map((module) => `import type * as ${module}Sig from "./_${module}/${module}.signal";`).join("\n")}

export const dictionary = makeDictionary(${libs.length ? libs.join(", ") : "base"}, {
  ${[
    ...databaseModules.map((module) => {
      const Module = capitalize(module);
      return `${module}: registerModelTrans<"${module}", ${module}Cnst.${Module}, ${module}Cnst.${Module}Insight, ${module}Doc.${Module}Filter, ${module}Sig.${Module}Slice, ${module}Sig.${Module}Endpoint, typeof ${module}.dictionary>(${module}.dictionary.applyBaseSignal("${module}" as const))`;
    }),
    ...scalarModules.map(
      (module) =>
        `${module}: registerScalarTrans<"${module}", ${module}Cnst.${capitalize(module)}, typeof ${module}.dictionary>(${module}.dictionary)`,
    ),
    ...serviceModules.map(
      (module) =>
        `${module}: registerServiceTrans<"${module}", ${signaledServiceModules.has(module) ? `${module}Sig.${capitalize(module)}Endpoint` : "never"}, typeof ${module}.dictionary>(${module}.dictionary)`,
    ),
  ].join(",\n  ")}
});
 
export const { Err, translate, msg, getDictionary, getAllDictionary, __Dict_Key__, __Error_Key__ } = makeTrans(dictionary${options.length ? `, { ${options.join(", ")} }` : ""});
`;
}
