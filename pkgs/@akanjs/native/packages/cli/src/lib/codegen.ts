// Swift and Kotlin bindings generated from a plugin spec (PL-10, docs/architecture.md "플러그인
// 코드 생성"). For every method: an argument struct decoded from the call's JSON (INVALID_ARGS
// with the field path when it does not match), a result struct encoded back, a typed method in a
// `<Plugin>PluginSpec` protocol / interface, and a `handle(call)` that dispatches to it. Events get
// typed emit helpers. A method whose types cannot be expressed keeps the raw AkanNativeCall, with the
// reason next to it, instead of silently losing type information (react-native-codegen turns such
// types into Any / Promise<void>: parsers-primitives.js:345-381, 543-549).

import { join, relative } from "node:path";
import { generateKotlin } from "./codegen-kotlin.ts";
import { buildModel } from "./codegen-model.ts";
import { generateSwift } from "./codegen-swift.ts";
import { desktopEntries } from "./desktopentry.ts";
import { CliError } from "./log.ts";
import type { AndroidManifest, PluginManifest, ResolvedPlugin } from "./project.ts";
import { type Declaration, type PluginSpec, readPluginSpec, type TypeNode } from "./spec.ts";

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
  const entries = [
    ["ios", manifest.ios],
    ["android", manifest.android],
    ...desktopEntries(manifest).map((entry) => ["desktop", entry] as const),
  ] as const;
  for (const [platform, entry] of entries) {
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
