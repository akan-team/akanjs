// Swift and Kotlin bindings generated from a plugin spec (PL-10, docs/architecture.md "플러그인
// 코드 생성"). For every method: an argument struct decoded from the call's JSON (INVALID_ARGS
// with the field path when it does not match), a result struct encoded back, a typed method in a
// `<Plugin>PluginSpec` protocol / interface, and a `handle(call)` that dispatches to it. Events get
// typed emit helpers. A method whose types cannot be expressed keeps the raw AkanNativeCall, with the
// reason next to it, instead of silently losing type information (react-native-codegen turns such
// types into Any / Promise<void>: parsers-primitives.js:345-381, 543-549).

import { join, relative } from "node:path";
import {
  buildModel,
  FILE_REF_FIELDS,
  type GenField,
  type GenMethod,
  type GenModel,
  type GenType,
  header,
} from "./codegen-model.ts";
import { caseNames, methodsCollide } from "./codegen-names.ts";
import { generateSwift } from "./codegen-swift.ts";
import { CliError } from "./log.ts";
import type { AndroidManifest, PluginManifest, ResolvedPlugin } from "./project.ts";
import { type Declaration, type PluginSpec, readPluginSpec, type TypeNode } from "./spec.ts";

// ------------------------------------------------------------------ Kotlin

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

const replyType = (m: GenMethod) =>
  m.result === null
    ? "AkanNativeVoidReply"
    : `AkanNativeReply<${kotlinType(m.result.type)}${m.result.nullable ? "?" : ""}>`;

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
  const out: string[] = [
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
  ];

  for (const e of model.enums) {
    const cases = caseNames(model, e, "snake");
    out.push(...docLines(e.doc, ""));
    out.push(`enum class ${e.name}(val json: String) {`);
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
  }

  for (const s of model.structs) {
    const nullableType = (f: GenField) => f.optional || f.nullable || f.type.t === "any";
    out.push(...docLines(s.doc, ""));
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
  }

  const iface = `${model.prefix}PluginSpec`;
  out.push(`/** The ${model.pluginId} API as Kotlin methods. Implement this instead of writing handle(call). */`);
  out.push(`interface ${iface} : AkanNativePlugin {`);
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
  out.push(
    "    override fun handle(call: AkanNativeCall) = akanNativeDispatch(call)",
    "",
    "    /** The generated dispatch: a plugin that overrides handle(call) itself can still end with it. */",
    "    fun akanNativeDispatch(call: AkanNativeCall) {",
    "        when (call.method) {",
  );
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
    "}",
    "",
  );

  if (model.events.length) {
    out.push(
      `/** Typed emit for the ${model.pluginId} events: \`${model.prefix}Events(context).${model.events[0]!.name}(…)\`. */`,
    );
    out.push(`class ${model.prefix}Events(private val context: AkanNativePluginContext) {`);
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
  }
  return out.join("\n");
}

// ------------------------------------------------------------------ plugins

/** Where the spec and the manifest disagree (method and event names, platform subsets). */
export function specProblems(manifest: PluginManifest, spec: PluginSpec): string[] {
  const problems: string[] = [];
  const names = [...new Set(spec.methods.map((m) => m.name))];
  const events = spec.eventTypes.map((e) => e.name);
  const where = `${spec.api}${spec.events ? ` / ${spec.events}` : ""}`;
  for (const m of manifest.methods)
    if (!names.includes(m)) problems.push(`method ${m} is in native-plugin.json but not in ${where}`);
  for (const m of names)
    if (!manifest.methods.includes(m)) problems.push(`method ${m} is in ${where} but not in native-plugin.json`);
  for (const e of manifest.events)
    if (!events.includes(e))
      problems.push(
        `event ${e} is in native-plugin.json but not in ${spec.events ?? "an Events interface (definePlugin<Api, Events>)"}`,
      );
  for (const e of events)
    if (!manifest.events.includes(e)) problems.push(`event ${e} is in ${spec.events} but not in native-plugin.json`);
  for (const platform of ["ios", "android", "desktop"] as const) {
    const entry = manifest[platform];
    if (!entry || typeof entry !== "object") continue;
    for (const m of entry.methods ?? [])
      if (!manifest.methods.includes(m)) problems.push(`${platform}.methods lists ${m}, which is not a method`);
    for (const e of entry.events ?? [])
      if (!manifest.events.includes(e)) problems.push(`${platform}.events lists ${e}, which is not an event`);
  }
  for (const e of spec.eventTypes) {
    const bytes = byteType(e.type, spec.declarations);
    if (bytes)
      problems.push(
        `event ${e.name} carries ${bytes}: events are JSON; send a FileRef (or base64 for a few bytes) instead`,
      );
  }
  return problems;
}

/** Binary types that must not travel in an event (architecture review stage 4: bytes are owned, and only FileRefs carry them). */
const BYTE_TYPES = new Set([
  "Uint8Array",
  "Uint8ClampedArray",
  "Int8Array",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Blob",
  "File",
  "Buffer",
]);

/** The first binary type a payload type reaches, through the spec's own declarations, or null. */
function byteType(node: TypeNode, declarations: Map<string, Declaration>, seen = new Set<string>()): string | null {
  switch (node.kind) {
    case "ref": {
      if (BYTE_TYPES.has(node.name)) return node.name;
      if (seen.has(node.name)) return null;
      seen.add(node.name);
      const decl = declarations.get(node.name);
      if (!decl) return null;
      if (decl.kind === "alias") return byteType(decl.type, declarations, seen);
      for (const f of decl.fields) {
        const found = byteType(f.type, declarations, seen);
        if (found) return found;
      }
      return null;
    }
    case "array":
    case "record":
    case "nullable":
      return byteType(node.of, declarations, seen);
    case "union":
    case "intersection":
      for (const part of node.of) {
        const found = byteType(part, declarations, seen);
        if (found) return found;
      }
      return null;
    case "object":
      for (const f of node.fields) {
        const found = byteType(f.type, declarations, seen);
        if (found) return found;
      }
      return null;
    case "unsupported":
      return [...BYTE_TYPES].find((t) => new RegExp(`\\b${t}\\b`).test(node.text)) ?? null;
    default:
      return null;
  }
}

/** The generated source for one plugin on one platform (file name relative to the gen folder). */
export function pluginBindings(
  plugin: ResolvedPlugin,
  platform: "ios" | "android",
  appDir: string,
): { file: string; text: string } {
  const { manifest } = plugin;
  const native = manifest[platform];
  if (!native || typeof native !== "object")
    throw new CliError(`plugin ${manifest.id}: no ${platform} implementation to generate bindings for`);
  const spec = readPluginSpec(plugin.dir);
  const problems = specProblems(manifest, spec);
  if (problems.length)
    throw new CliError(
      `plugin ${manifest.id}: the spec does not match native-plugin.json:\n  - ${problems.join("\n  - ")}`,
    );
  const model = buildModel(spec, manifest.id, {
    methods: native.methods ?? manifest.methods,
    events: native.events ?? manifest.events,
    source: relative(appDir, spec.file) || spec.file,
  });
  if (platform === "ios") return { file: `${model.prefix}PluginSpec.swift`, text: generateSwift(model) };
  const pkg = (native as AndroidManifest).class.replace(/\.[^.]+$/, "");
  return { file: join(...pkg.split("."), `${model.prefix}PluginSpec.kt`), text: generateKotlin(model, pkg) };
}

// ------------------------------------------------------------------ stubs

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
