import {
  FILE_REF_FIELDS,
  type GenEnum,
  type GenMethod,
  type GenModel,
  type GenStruct,
  type GenType,
  header,
} from "./codegen-model.ts";
import { caseNames, methodsCollide } from "./codegen-names.ts";

const SWIFT_KEYWORDS = new Set(
  "associatedtype class deinit enum extension fileprivate func import init inout internal let operator private precedencegroup protocol public rethrows static struct subscript typealias var break case catch continue default defer do else fallthrough for guard if in repeat return throw switch where while Any as await false is nil self Self super throws true try".split(
    " ",
  ),
);

const swiftName = (name: string) => (SWIFT_KEYWORDS.has(name) ? `\`${name}\`` : name);

const docLines = (doc: string | undefined, indent: string) =>
  doc ? doc.split("\n").map((l) => `${indent}/// ${l}`.trimEnd()) : [];

function swiftType(type: GenType): string {
  switch (type.t) {
    case "string":
      return "String";
    case "number":
      return "Double";
    case "boolean":
      return "Bool";
    case "any":
      return "Any";
    case "enum":
    case "struct":
      return type.name;
    case "array":
      return `[${swiftType(type.of)}]`;
    case "map":
      return `[String: ${swiftType(type.of)}]`;
  }
}

/** Expression decoding `value` (an Any?) at `path` (a String expression). */
function swiftDecode(type: GenType, value: string, path: string, depth = 0): string {
  switch (type.t) {
    case "string":
      return `try AkanNativeJSON.string(${value}, ${path})`;
    case "number":
      return `try AkanNativeJSON.number(${value}, ${path})`;
    case "boolean":
      return `try AkanNativeJSON.bool(${value}, ${path})`;
    case "any":
      return `try AkanNativeJSON.any(${value}, ${path})`;
    case "enum":
    case "struct":
      return `try ${type.name}(akanNative: ${value}, at: ${path})`;
    case "array":
      return `try AkanNativeJSON.array(${value}, ${path}) { v${depth}, p${depth} in ${swiftDecode(type.of, `v${depth}`, `p${depth}`, depth + 1)} }`;
    case "map":
      return `try AkanNativeJSON.map(${value}, ${path}) { v${depth}, p${depth} in ${swiftDecode(type.of, `v${depth}`, `p${depth}`, depth + 1)} }`;
  }
}

function swiftEncode(type: GenType, value: string, depth = 0): string {
  switch (type.t) {
    case "string":
    case "number":
    case "boolean":
    case "any":
      return value;
    case "enum":
      return `${value}.rawValue`;
    case "struct":
      return `${value}.akanNativeJSON`;
    case "array":
      return type.of.t === "string" || type.of.t === "number" || type.of.t === "boolean"
        ? value
        : `${value}.map { e${depth} in ${swiftEncode(type.of, `e${depth}`, depth + 1)} }`;
    case "map":
      return type.of.t === "string" || type.of.t === "number" || type.of.t === "boolean"
        ? value
        : `${value}.mapValues { e${depth} in ${swiftEncode(type.of, `e${depth}`, depth + 1)} }`;
  }
}

const hasAny = (type: GenType, model: GenModel, seen = new Set<string>()): boolean => {
  if (type.t === "any") return true;
  if (type.t === "array" || type.t === "map") return hasAny(type.of, model, seen);
  if (type.t === "struct" && !seen.has(type.name)) {
    seen.add(type.name);
    return model.structs.find((s) => s.name === type.name)?.fields.some((f) => hasAny(f.type, model, seen)) ?? false;
  }
  return false;
};

const replyType = (m: GenMethod) =>
  m.result === null ? "Void" : `${swiftType(m.result.type)}${m.result.nullable ? "?" : ""}`;

export function generateSwift(model: GenModel): string {
  methodsCollide(model, ["handle", "startListening", "stopListening"]);
  return [
    `// ${header(model)}`,
    "",
    "import Foundation",
    "",
    ...model.enums.flatMap((e) => enumLines(model, e)),
    ...model.structs.flatMap((s) => structLines(model, s)),
    ...protocolLines(model),
    ...dispatchLines(model),
    ...eventLines(model),
  ].join("\n");
}

function enumLines(model: GenModel, e: GenEnum): string[] {
  const cases = caseNames(model, e, "camel");
  const out = [...docLines(e.doc, ""), `enum ${e.name}: String, Sendable, CaseIterable {`];
  for (const [i, value] of e.values.entries()) out.push(`    case ${swiftName(cases[i]!)} = ${JSON.stringify(value)}`);
  out.push(
    "",
    "    init(akanNative value: Any?, at path: String) throws {",
    `        self = try AkanNativeJSON.literal(value, path, Self.self)`,
    "    }",
    "}",
    "",
  );
  return out;
}

function structLines(model: GenModel, s: GenStruct): string[] {
  // Plain data compares by value (Kotlin data classes already do); `Any` fields cannot.
  const conformances = s.fields.some((f) => hasAny(f.type, model)) ? "@unchecked Sendable" : "Sendable, Equatable";
  const out = [...docLines(s.doc, ""), `struct ${s.name}: ${conformances} {`];
  for (const f of s.fields) {
    out.push(...docLines(f.doc, "    "));
    out.push(
      `    var ${swiftName(f.name)}: ${swiftType(f.type)}${f.optional || f.nullable || f.type.t === "any" ? "?" : ""}`,
    );
  }
  // A memberwise init with defaults for the optional fields, since plugins build results.
  const params = s.fields.map(
    (f) =>
      `${swiftName(f.name)}: ${swiftType(f.type)}${f.optional || f.nullable || f.type.t === "any" ? "? = nil" : ""}`,
  );
  if (s.fields.length) {
    out.push("", `    init(${params.join(", ")}) {`);
    for (const f of s.fields) out.push(`        self.${f.name} = ${swiftName(f.name)}`);
    out.push("    }", "");
  } else out.push("    init() {}", "");
  if (s.fileRef) {
    const rest = s.fields.filter((f) => !FILE_REF_FIELDS.includes(f.name));
    const restParams = rest.map(
      (f) =>
        `${swiftName(f.name)}: ${swiftType(f.type)}${f.optional || f.nullable || f.type.t === "any" ? "? = nil" : ""}`,
    );
    const args = s.fields.map(
      (f) => `${swiftName(f.name)}: ${FILE_REF_FIELDS.includes(f.name) ? `file.${f.name}` : swiftName(f.name)}`,
    );
    out.push(
      `    init(${["file: AkanNativeFileRef", ...restParams].join(", ")}) {`,
      `        self.init(${args.join(", ")})`,
      "    }",
      "",
    );
  }
  out.push(
    "    init(akanNative value: Any?, at path: String) throws {",
    `        ${s.fields.length ? "let o =" : "_ ="} try AkanNativeJSON.object(value, path)`,
  );
  for (const f of s.fields) {
    const key = JSON.stringify(f.name);
    const decode = swiftDecode(f.type, "$0", `AkanNativeJSON.key(path, ${key})`);
    if (f.optional || f.nullable || f.type.t === "any")
      out.push(`        self.${f.name} = try AkanNativeJSON.optional(o[${key}]) { ${decode} }`);
    else out.push(`        self.${f.name} = ${swiftDecode(f.type, `o[${key}]`, `AkanNativeJSON.key(path, ${key})`)}`);
  }
  out.push("    }", "");
  out.push(
    "    var akanNativeJSON: [String: Any] {",
    `        ${s.fields.length ? "var" : "let"} o: [String: Any] = [:]`,
  );
  for (const f of s.fields) {
    const key = JSON.stringify(f.name);
    const self = `self.${f.name}`;
    if (f.optional || f.nullable || f.type.t === "any") {
      const nullValue = f.nullable && !f.optional ? "NSNull()" : null;
      out.push(
        `        if let v = ${self} { o[${key}] = ${swiftEncode(f.type, "v")} }${nullValue ? ` else { o[${key}] = ${nullValue} }` : ""}`,
      );
    } else out.push(`        o[${key}] = ${swiftEncode(f.type, self)}`);
  }
  out.push("        return o", "    }", "}", "");
  return out;
}

function protocolLines(model: GenModel): string[] {
  const out = [
    `/// The ${model.pluginId} API as Swift methods. Conform the plugin class to this instead of writing handle(_:).`,
    "@MainActor",
    `protocol ${model.prefix}PluginSpec: AkanNativePlugin {`,
  ];
  for (const m of model.methods) {
    out.push(...docLines(m.doc, "    "));
    if (m.untyped) {
      out.push(`    /// Untyped: ${m.untyped}.`, `    func ${swiftName(m.name)}(_ call: AkanNativeCall)`);
      continue;
    }
    const params = [...(m.args ? [`_ args: ${m.args}`] : []), `_ reply: AkanNativeReply<${replyType(m)}>`];
    out.push(`    func ${swiftName(m.name)}(${params.join(", ")})`);
  }
  out.push("}", "");
  return out;
}

function dispatchLines(model: GenModel): string[] {
  const out = [
    `extension ${model.prefix}PluginSpec {`,
    "    func handle(_ call: AkanNativeCall) {",
    "        akanNativeDispatch(call)",
    "    }",
    "",
    "    /// The generated dispatch: a plugin that implements handle(_:) itself can still end with it.",
    "    func akanNativeDispatch(_ call: AkanNativeCall) {",
    "        switch call.method {",
  ];
  for (const m of model.methods) {
    out.push(`        case ${JSON.stringify(m.name)}:`);
    if (m.untyped) {
      out.push(`            ${swiftName(m.name)}(call)`);
      continue;
    }
    const reply =
      m.result === null
        ? "AkanNativeReply(call) { _ in nil }"
        : `AkanNativeReply(call) { ${m.result.nullable ? `$0.map { ${swiftEncode(m.result.type, "$0")} } ?? NSNull()` : swiftEncode(m.result.type, "$0")} }`;
    if (m.args) {
      out.push(
        `            guard let args = AkanNativeJSON.decode(call, { try ${m.args}(akanNative: $0, at: "") }) else { return }`,
      );
      out.push(`            ${swiftName(m.name)}(args, ${reply})`);
    } else out.push(`            ${swiftName(m.name)}(${reply})`);
  }
  out.push(
    "        default:",
    '            call.reject(.notFound, "unknown method \\(call.method)")',
    "        }",
    "    }",
    "}",
    "",
  );
  return out;
}

function eventLines(model: GenModel): string[] {
  if (!model.events.length) return [];
  const out = [
    `/// Typed emit for the ${model.pluginId} events: \`${model.prefix}Events(context).${model.events[0]!.name}(…)\`.`,
    "@MainActor",
    `struct ${model.prefix}Events {`,
    "    let context: AkanNativePluginContext",
    "",
    "    init(_ context: AkanNativePluginContext) {",
    "        self.context = context",
    "    }",
  ];
  for (const e of model.events) {
    out.push("");
    out.push(...docLines(e.doc, "    "));
    if (!e.type) {
      out.push(
        `    /// Untyped: ${e.untyped}.`,
        `    func ${swiftName(e.name)}(_ data: Any?) {`,
        `        context.emit(${JSON.stringify(e.name)}, data)`,
        "    }",
      );
      continue;
    }
    const t = `${swiftType(e.type)}${e.nullable ? "?" : ""}`;
    const value = e.nullable ? `data.map { ${swiftEncode(e.type, "$0")} } ?? NSNull()` : swiftEncode(e.type, "data");
    out.push(
      `    func ${swiftName(e.name)}(_ data: ${t}) {`,
      `        context.emit(${JSON.stringify(e.name)}, ${value})`,
      "    }",
    );
  }
  out.push("}", "");
  return out;
}

/** A Swift plugin class that conforms to the generated protocol, every method still to write. */
export function swiftStub(model: GenModel, className: string): string {
  const out = [
    "import Foundation",
    "",
    `/// ${model.pluginId}: generated by \`akan-native plugin stub\` from ${model.source}.`,
    `final class ${className}: ${model.prefix}PluginSpec {`,
  ];
  out.push(
    `    static let id = ${JSON.stringify(model.pluginId)}`,
    "    private let context: AkanNativePluginContext",
    "",
    "    init(context: AkanNativePluginContext) {",
    "        self.context = context",
    "    }",
  );
  for (const m of model.methods) {
    out.push("");
    if (m.untyped) {
      out.push(
        `    /// Untyped: ${m.untyped}.`,
        `    func ${swiftName(m.name)}(_ call: AkanNativeCall) {`,
        `        call.reject(.unsupported, "${m.name} is not implemented yet")`,
        "    }",
      );
      continue;
    }
    const params = [...(m.args ? [`_ args: ${m.args}`] : []), `_ reply: AkanNativeReply<${replyType(m)}>`];
    out.push(
      `    func ${swiftName(m.name)}(${params.join(", ")}) {`,
      `        reply.reject(.unsupported, "${m.name} is not implemented yet")`,
      "    }",
    );
  }
  out.push("}", "");
  return out.join("\n");
}
