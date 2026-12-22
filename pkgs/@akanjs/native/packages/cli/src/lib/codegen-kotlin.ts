import {
  FILE_REF_FIELDS,
  type GenEnum,
  type GenField,
  type GenMethod,
  type GenModel,
  type GenStruct,
  type GenType,
  header,
} from "./codegen-model.ts";
import { caseNames, methodsCollide } from "./codegen-names.ts";

const KOTLIN_KEYWORDS = new Set(
  "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while".split(
    " ",
  ),
);

const kotlinName = (name: string) => (KOTLIN_KEYWORDS.has(name) ? `\`${name}\`` : name);

/** Kotlin block comments nest, so "image/*" in a KDoc would open a comment that never closes. */
const kdocSafe = (text: string) => text.replaceAll("*/", "*\\/").replaceAll("/*", "/\\*");

const docLines = (doc: string | undefined, indent: string) =>
  doc ? [`${indent}/**`, ...doc.split("\n").map((l) => `${indent} * ${kdocSafe(l)}`.trimEnd()), `${indent} */`] : [];

function kotlinType(type: GenType): string {
  switch (type.t) {
    case "string":
      return "String";
    case "number":
      return "Double";
    case "boolean":
      return "Boolean";
    case "any":
      return "Any";
    case "enum":
    case "struct":
      return type.name;
    case "array":
      return `List<${kotlinType(type.of)}>`;
    case "map":
      return `Map<String, ${kotlinType(type.of)}>`;
  }
}

function kotlinDecode(type: GenType, value: string, path: string, depth = 0): string {
  switch (type.t) {
    case "string":
      return `AkanNativeJson.string(${value}, ${path})`;
    case "number":
      return `AkanNativeJson.number(${value}, ${path})`;
    case "boolean":
      return `AkanNativeJson.bool(${value}, ${path})`;
    case "any":
      return `AkanNativeJson.any(${value}, ${path})`;
    case "enum":
    case "struct":
      return `${type.name}.fromAkanNative(${value}, ${path})`;
    case "array":
      return `AkanNativeJson.array(${value}, ${path}) { v${depth}, p${depth} -> ${kotlinDecode(type.of, `v${depth}`, `p${depth}`, depth + 1)} }`;
    case "map":
      return `AkanNativeJson.map(${value}, ${path}) { v${depth}, p${depth} -> ${kotlinDecode(type.of, `v${depth}`, `p${depth}`, depth + 1)} }`;
  }
}

function kotlinEncode(type: GenType, value: string, depth = 0): string {
  switch (type.t) {
    case "string":
    case "number":
    case "boolean":
    case "any":
      return value;
    case "enum":
      return `${value}.json`;
    case "struct":
      return `${value}.toAkanNative()`;
    case "array":
      return `AkanNativeJson.list(${value}) { e${depth} -> ${kotlinEncode(type.of, `e${depth}`, depth + 1)} }`;
    case "map":
      return `AkanNativeJson.dict(${value}) { e${depth} -> ${kotlinEncode(type.of, `e${depth}`, depth + 1)} }`;
  }
}

const replyType = (m: GenMethod) =>
  m.result === null
    ? "AkanNativeVoidReply"
    : `AkanNativeReply<${kotlinType(m.result.type)}${m.result.nullable ? "?" : ""}>`;

export function generateKotlin(model: GenModel, pkg: string): string {
  methodsCollide(model, [
    "handle",
    "startListening",
    "stopListening",
    "onNewIntent",
    "onConfigurationChanged",
    "onRestoredActivityResult",
    "destroy",
  ]);
  return [
    `// ${header(model)}`,
    `package ${pkg}`,
    "",
    "import com.akanjs.runtime.AkanNativeCall",
    "import com.akanjs.runtime.AkanNativeErrorCode",
    "import com.akanjs.runtime.AkanNativeFileRef",
    "import com.akanjs.runtime.AkanNativeJson",
    "import com.akanjs.runtime.AkanNativePlugin",
    "import com.akanjs.runtime.AkanNativePluginContext",
    "import com.akanjs.runtime.AkanNativeReply",
    "import com.akanjs.runtime.AkanNativeVoidReply",
    "import org.json.JSONObject",
    "",
    ...model.enums.flatMap((e) => enumLines(model, e)),
    ...model.structs.flatMap(structLines),
    ...interfaceLines(model),
    ...eventLines(model),
  ].join("\n");
}

function enumLines(model: GenModel, e: GenEnum): string[] {
  const cases = caseNames(model, e, "snake");
  const out = [...docLines(e.doc, ""), `enum class ${e.name}(val json: String) {`];
  for (const [i, value] of e.values.entries())
    out.push(`    ${kotlinName(cases[i]!)}(${JSON.stringify(value)})${i === e.values.length - 1 ? ";" : ","}`);
  out.push(
    "",
    "    companion object {",
    `        /** The entry for a JSON value, e.g. a state string from the platform; null if unknown. */`,
    `        fun from(json: String): ${e.name}? = entries.firstOrNull { it.json == json }`,
    "",
    `        fun fromAkanNative(value: Any?, path: String): ${e.name} {`,
    '            if (AkanNativeJson.isNull(value)) AkanNativeJson.string(value, path) // "… is required"',
    `            return (value as? String)?.let(::from) ?: throw AkanNativeJson.invalid(path, "one of " + entries.joinToString { it.json })`,
    "        }",
    "    }",
    "}",
    "",
  );
  return out;
}

function structLines(s: GenStruct): string[] {
  const nullableType = (f: GenField) => f.optional || f.nullable || f.type.t === "any";
  const out = docLines(s.doc, "");
  if (s.fields.length) {
    out.push(`data class ${s.name}(`);
    for (const f of s.fields) {
      out.push(...docLines(f.doc, "    "));
      out.push(`    val ${kotlinName(f.name)}: ${kotlinType(f.type)}${nullableType(f) ? "? = null" : ""},`);
    }
    out.push(") {");
  } else out.push(`class ${s.name} {`);
  if (s.fileRef) {
    const rest = s.fields.filter((f) => !FILE_REF_FIELDS.includes(f.name));
    const restParams = rest.map(
      (f) => `${kotlinName(f.name)}: ${kotlinType(f.type)}${nullableType(f) ? "? = null" : ""}`,
    );
    const args = s.fields.map(
      (f) => `${kotlinName(f.name)} = ${FILE_REF_FIELDS.includes(f.name) ? `file.${f.name}` : kotlinName(f.name)}`,
    );
    out.push(
      `    constructor(${["file: AkanNativeFileRef", ...restParams].join(", ")}) : this(${args.join(", ")})`,
      "",
    );
  }
  out.push("    fun toAkanNative(): JSONObject {", "        val o = JSONObject()");
  for (const f of s.fields) {
    const key = JSON.stringify(f.name);
    const self = `this.${kotlinName(f.name)}`;
    if (nullableType(f)) {
      const nullValue = f.nullable && !f.optional ? " ?: JSONObject.NULL" : "";
      const encoded = kotlinEncode(f.type, "it");
      if (nullValue)
        out.push(`        o.put(${key}, ${encoded === "it" ? self : `${self}?.let { ${encoded} }`}${nullValue})`);
      else out.push(`        ${self}?.let { o.put(${key}, ${kotlinEncode(f.type, "it")}) }`);
    } else out.push(`        o.put(${key}, ${kotlinEncode(f.type, self)})`);
  }
  out.push(
    "        return o",
    "    }",
    "",
    "    companion object {",
    `        fun fromAkanNative(value: Any?, path: String): ${s.name} {`,
    `            ${s.fields.length ? "val o = " : ""}AkanNativeJson.obj(value, path)`,
  );
  out.push(`            return ${s.name}(`);
  for (const f of s.fields) {
    const key = JSON.stringify(f.name);
    const decode = kotlinDecode(f.type, "v", `AkanNativeJson.key(path, ${key})`);
    if (nullableType(f))
      out.push(`                ${kotlinName(f.name)} = AkanNativeJson.optional(o.opt(${key})) { v -> ${decode} },`);
    else
      out.push(
        `                ${kotlinName(f.name)} = ${kotlinDecode(f.type, `o.opt(${key})`, `AkanNativeJson.key(path, ${key})`)},`,
      );
  }
  out.push("            )", "        }", "    }", "}", "");
  return out;
}

function interfaceLines(model: GenModel): string[] {
  const out = [
    `/** The ${model.pluginId} API as Kotlin methods. Implement this instead of writing handle(call). */`,
    `interface ${model.prefix}PluginSpec : AkanNativePlugin {`,
  ];
  for (const m of model.methods) {
    if (m.untyped) {
      const note = `Untyped: ${m.untyped}.`;
      out.push(
        ...docLines(m.doc ? `${m.doc}\n\n${note}` : note, "    "),
        `    fun ${kotlinName(m.name)}(call: AkanNativeCall)`,
        "",
      );
      continue;
    }
    out.push(...docLines(m.doc, "    "));
    const params = [...(m.args ? [`args: ${m.args}`] : []), `reply: ${replyType(m)}`];
    out.push(`    fun ${kotlinName(m.name)}(${params.join(", ")})`, "");
  }
  out.push(...dispatchLines(model), "}", "");
  return out;
}

function dispatchLines(model: GenModel): string[] {
  const out = [
    "    override fun handle(call: AkanNativeCall) = akanNativeDispatch(call)",
    "",
    "    /** The generated dispatch: a plugin that overrides handle(call) itself can still end with it. */",
    "    fun akanNativeDispatch(call: AkanNativeCall) {",
    "        when (call.method) {",
  ];
  for (const m of model.methods) {
    if (m.untyped) {
      out.push(`            ${JSON.stringify(m.name)} -> ${kotlinName(m.name)}(call)`);
      continue;
    }
    const reply =
      m.result === null
        ? "AkanNativeVoidReply(call)"
        : `AkanNativeReply(call) { ${m.result.nullable ? `it?.let { v -> ${kotlinEncode(m.result.type, "v")} } ?: JSONObject.NULL` : kotlinEncode(m.result.type, "it")} }`;
    if (m.args) {
      out.push(
        `            ${JSON.stringify(m.name)} -> {`,
        `                val args = AkanNativeJson.decode(call) { ${m.args}.fromAkanNative(it, "") } ?: return`,
        `                ${kotlinName(m.name)}(args, ${reply})`,
        "            }",
      );
    } else out.push(`            ${JSON.stringify(m.name)} -> ${kotlinName(m.name)}(${reply})`);
  }
  out.push(
    `            else -> call.reject(AkanNativeErrorCode.NOT_FOUND, "unknown method \${call.method}")`,
    "        }",
    "    }",
  );
  return out;
}

function eventLines(model: GenModel): string[] {
  if (!model.events.length) return [];
  const out = [
    `/** Typed emit for the ${model.pluginId} events: \`${model.prefix}Events(context).${model.events[0]!.name}(…)\`. */`,
    `class ${model.prefix}Events(private val context: AkanNativePluginContext) {`,
  ];
  for (const e of model.events) {
    out.push(...docLines(e.doc, "    "));
    if (!e.type) {
      out.push(
        `    /** Untyped: ${kdocSafe(e.untyped!)}. */`,
        `    fun ${kotlinName(e.name)}(data: Any?) = context.emit(${JSON.stringify(e.name)}, data)`,
        "",
      );
      continue;
    }
    const t = `${kotlinType(e.type)}${e.nullable ? "?" : ""}`;
    const value = e.nullable
      ? `data?.let { ${kotlinEncode(e.type, "it")} } ?: JSONObject.NULL`
      : kotlinEncode(e.type, "data");
    out.push(`    fun ${kotlinName(e.name)}(data: ${t}) = context.emit(${JSON.stringify(e.name)}, ${value})`, "");
  }
  if (out.at(-1) === "") out.pop();
  out.push("}", "");
  return out;
}

/** A Kotlin plugin class that implements the generated interface, every method still to write. */
export function kotlinStub(model: GenModel, pkg: string, className: string): string {
  const out = [
    `package ${pkg}`,
    "",
    "import com.akanjs.runtime.AkanNativeCall",
    "import com.akanjs.runtime.AkanNativeErrorCode",
    "import com.akanjs.runtime.AkanNativePluginContext",
    "import com.akanjs.runtime.AkanNativeReply",
    "import com.akanjs.runtime.AkanNativeVoidReply",
    "",
    `/** ${model.pluginId}: generated by \`akan-native plugin stub\` from ${model.source}. */`,
    `class ${className}(private val context: AkanNativePluginContext) : ${model.prefix}PluginSpec {`,
  ];
  model.methods.forEach((m, i) => {
    if (i) out.push("");
    const todo = `reject(AkanNativeErrorCode.UNSUPPORTED, "${m.name} is not implemented yet")`;
    if (m.untyped) {
      out.push(
        `    /** Untyped: ${kdocSafe(m.untyped)}. */`,
        `    override fun ${kotlinName(m.name)}(call: AkanNativeCall) {`,
        `        call.${todo}`,
        "    }",
      );
      return;
    }
    const params = [...(m.args ? [`args: ${m.args}`] : []), `reply: ${replyType(m)}`];
    out.push(`    override fun ${kotlinName(m.name)}(${params.join(", ")}) {`, `        reply.${todo}`, "    }");
  });
  out.push("}", "");
  return out.join("\n");
}
