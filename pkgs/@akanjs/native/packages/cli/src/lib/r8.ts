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
