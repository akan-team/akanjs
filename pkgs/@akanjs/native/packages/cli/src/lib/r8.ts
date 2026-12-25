import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { CliError } from "./log.ts";

export const CLASS_NAME = /^[\w$]+(\.[\w$]+)*$/;

/** The options a library's rules may use: none of them names a file. */
const OPTIONS = new Set(
  [
    "keep keepclassmembers keepclasseswithmembers keepnames keepclassmembernames keepclasseswithmembernames if",
    "keepattributes keepdirectories keepkotlinmetadata keeppackagenames keepparameternames dontwarn dontnote",
    "assumenosideeffects assumevalues assumenoexternalsideeffects assumenoescapingparameters assumenoexternalreturnvalues",
    "checkdiscard convertchecknotnull identifiernamestring processkotlinnullchecks maximumremovedandroidloglevel",
    "adaptclassstrings adaptkotlinmetadata adaptresourcefilenames adaptresourcefilecontents renamesourcefileattribute",
    "allowaccessmodification dontobfuscate dontoptimize dontpreverify dontshrink optimizationpasses optimizations",
    "flattenpackagehierarchy repackageclasses mergeinterfacesaggressively overloadaggressively useuniqueclassmembernames",
    "dontusemixedcaseclassnames dontskipnonpubliclibraryclasses dontskipnonpubliclibraryclassmembers",
    "android ignorewarnings shrinkunusedprotofields verbose whyareyoukeeping",
  ].flatMap((line) => line.split(" ")),
);

/** What in a library's rules is no option it may use; null when there is nothing of the kind. */
export function otherOption(rules: string): string | null {
  const bare = rules
    // R8 ends a comment at \n only, and "." would end it at \r and U+2028 as well.
    .replace(/#[^\n]*/g, " ")
    .replace(/(["'])([\w.$*?/]*)\1/g, "$2 ")
    // An annotation stands before a class or member; before anything else R8 takes the name after @ for a file's.
    .replace(/@\s*[\w.$*?]+\s+(?=[\w$*?<!@])/g, " ")
    .replace(/-optimizations\b[^-@"']*/g, " ")
    // A hyphen after a letter belongs to the name, as in ProfileStore$-CC and firebase-auth-api.
    .replace(/(?<![\w$.*?/@-])[A-Za-z_$*][\w$.*?-]*/g, " ");
  for (const [found, option] of bare.matchAll(/-(?!\d)(\w*)|[@"']\S*/g))
    if (!option || !OPTIONS.has(option)) return found;
  return null;
}

export function checkRules(from: string, rules: string): void {
  const option = otherOption(rules);
  if (option) throw new CliError(`${from} has ${option}; a library's rules may use only R8 options that name no file`);
}

interface RuleSource {
  coordinate: string;
  proguard?: string;
  res?: string;
}

/** Every rule file among R8's arguments but `own`, the app's: what a library wrote or aapt2 copied from one. */
export function checkRuleFiles(args: string[], own: string, libraries: RuleSource[]): void {
  for (const path of args.filter((arg, i) => args[i - 1] === "--pg-conf" && arg !== own)) {
    const rules = readFileSync(path, "utf8");
    if (!otherOption(rules)) continue;
    // aapt2 --proguard writes "# Referenced at <file>:<line>" above each rule.
    const places = rules.split(/^(?=# Referenced at )/m).filter((rule) => otherOption(rule));
    const library = libraries.find(
      ({ proguard, res }) => proguard === path || (res && places.some((p) => p.startsWith(`# Referenced at ${res}/`))),
    );
    checkRules(library ? `${library.coordinate}: ${basename(path)}` : path, rules);
  }
}

/** R8's list of classes that libraries name and nobody ships, as lines for a plugin's manifest; null for another failure. */
export function missingClasses(output: string): string | null {
  const names = [...output.matchAll(/Missing class ([\w.$]+)/g)].flatMap(([, name]) => name ?? []);
  if (!names.length) return null;
  const rules = [...new Set(names)].sort().map((name) => `"-dontwarn ${name}"`);
  const from = [
    ...new Set([...output.matchAll(/referenced from: [^\n]*?([\w.]+\.[A-Z]\w*)/g)].map(([, name]) => name)),
  ];
  return [
    `R8 stopped: libraries name ${rules.length === 1 ? "a class" : `${rules.length} classes`} that nothing in the app brings${from.length ? ` (${from.slice(0, 3).join(", ")}${from.length > 3 ? ", …" : ""})` : ""}.`,
    "Look for the R8 or ProGuard rules in the vendor's guide first. If the app never uses that part, add these lines to",
    "`android.proguard` in the native-plugin.json that brings the library:",
    `  ${rules.join(",\n  ")}`,
  ].join("\n");
}
