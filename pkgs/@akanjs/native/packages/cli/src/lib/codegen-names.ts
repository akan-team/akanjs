import type { GenEnum, GenModel } from "./codegen-model.ts";
import { CliError } from "./log.ts";

function checkIdentifier(model: GenModel, name: string, what: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new CliError(`plugin ${model.pluginId}: ${what} "${name}" is not a valid Swift / Kotlin identifier`);
}

/** Enum case names: lowerCamel for Swift, UPPER_SNAKE for Kotlin, unique within the enum. */
export function caseNames(model: GenModel, e: GenEnum, style: "camel" | "snake"): string[] {
  const words = (value: string) =>
    value
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean);
  const names = e.values.map((value) => {
    const w = words(value);
    let name =
      style === "camel"
        ? w.map((x, i) => (i === 0 ? x.toLowerCase() : x[0]!.toUpperCase() + x.slice(1).toLowerCase())).join("")
        : w.map((x) => x.toUpperCase()).join("_");
    if (!name) name = style === "camel" ? "empty" : "EMPTY";
    if (/^\d/.test(name)) name = `_${name}`;
    // `.none` on an Optional<Enum> means nil (Swift only warns), a trap for `x?.type == .none`.
    if (style === "camel" && (name === "none" || name === "some")) name = `${name}_`;
    return name;
  });
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new CliError(`plugin ${model.pluginId}: the values of ${e.name} map to the same case name ${dup}`);
  return names;
}

export function methodsCollide(model: GenModel, reserved: string[]) {
  for (const m of model.methods) {
    checkIdentifier(model, m.name, "method");
    if (reserved.includes(m.name))
      throw new CliError(`plugin ${model.pluginId}: method ${m.name} clashes with the plugin protocol's own ${m.name}`);
  }
  for (const e of model.events) checkIdentifier(model, e.name, "event");
  for (const s of model.structs) for (const f of s.fields) checkIdentifier(model, f.name, `field ${s.name}.`);
}
