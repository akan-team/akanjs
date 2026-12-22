import { CliError } from "./log.ts";
import { type Field, interfaceFields, lookup, type Method, type PluginSpec, type TypeNode } from "./spec.ts";

export type GenType =
  | { t: "string" | "number" | "boolean" | "any" }
  | { t: "enum"; name: string }
  | { t: "struct"; name: string }
  | { t: "array"; of: GenType }
  | { t: "map"; of: GenType };

export interface GenField {
  /** The JSON key. */
  name: string;
  type: GenType;
  /** `name?:` — may be missing; results leave it out when nil. */
  optional: boolean;
  /** `| null` — results write null when nil. */
  nullable: boolean;
  doc?: string;
}

export interface GenStruct {
  name: string;
  doc?: string;
  fields: GenField[];
  /** Extends FileRef: gets a constructor taking the runtime AkanNativeFileRef for url, mime and size. */
  fileRef?: true;
}

export const FILE_REF_FIELDS = ["url", "mime", "size"];

export interface GenEnum {
  name: string;
  doc?: string;
  values: string[];
}

export interface GenMethod {
  name: string;
  doc?: string;
  /** Missing for methods without an argument. */
  args?: string;
  /** null for Promise<void>. */
  result: { type: GenType; nullable: boolean } | null;
  /** Set when the types cannot be generated: the method gets the raw AkanNativeCall. */
  untyped?: string;
}

export interface GenEvent {
  name: string;
  doc?: string;
  /** null when the payload type cannot be generated (the helper then takes Any). */
  type: GenType | null;
  nullable: boolean;
  untyped?: string;
}

export interface GenModel {
  pluginId: string;
  /** PascalCase plugin id, the prefix of every generated name (all iOS plugins share one Swift module). */
  prefix: string;
  source: string;
  structs: GenStruct[];
  enums: GenEnum[];
  methods: GenMethod[];
  events: GenEvent[];
}

const pascal = (text: string) =>
  text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");

class Unsupported extends Error {}

class ModelTypes {
  readonly prefix: string;
  readonly #spec: PluginSpec;
  readonly #pluginId: string;
  #structs = new Map<string, GenStruct>();
  #enums = new Map<string, GenEnum>();
  /** Named declarations being resolved, so recursive types refer to themselves by name. */
  readonly #resolving = new Set<string>();

  constructor(spec: PluginSpec, pluginId: string) {
    this.prefix = pascal(pluginId);
    this.#spec = spec;
    this.#pluginId = pluginId;
  }

  sorted(): Pick<GenModel, "structs" | "enums"> {
    const sortByName = <T extends { name: string }>(list: Iterable<T>) =>
      [...list].sort((a, b) => a.name.localeCompare(b.name));
    return { structs: sortByName(this.#structs.values()), enums: sortByName(this.#enums.values()) };
  }

  attempt<T>(resolveMember: () => T, untyped: (reason: string) => T): T {
    // Resolve into scratch maps first, so an unsupported method leaves no half-made types behind.
    const structs = new Map(this.#structs);
    const enums = new Map(this.#enums);
    try {
      return resolveMember();
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error;
      this.#structs = structs;
      this.#enums = enums;
      this.#resolving.clear();
      return untyped(error.message);
    }
  }

  argument(method: string, param: NonNullable<Method["param"]>): string {
    const context = `${method}(${param.name})`;
    if (param.type.kind === "nullable") throw new Unsupported(`${context}: the argument cannot be null`);
    const fields = this.#objectFields(param.type, context);
    if (!fields) throw new Unsupported(`${context}: the argument must be an object type`);
    if (param.type.kind !== "ref") return this.#struct(`${this.prefix}${pascal(method)}Args`, fields, context).name;
    const doc = lookup(this.#spec, param.type.name)?.doc;
    return this.#struct(this.#named(param.type.name), fields, context, doc).name;
  }

  /** `nameHint` names an anonymous object or string union found here. */
  resolve(node: TypeNode, nameHint: string, context: string): { type: GenType; nullable: boolean } {
    if (node.kind === "nullable") {
      const inner = this.resolve(node.of, nameHint, context);
      return { type: inner.type, nullable: true };
    }
    return { type: this.#resolveType(node, nameHint, context), nullable: false };
  }

  #resolveType(node: TypeNode, nameHint: string, context: string): GenType {
    switch (node.kind) {
      case "string":
      case "number":
      case "boolean":
        return { t: node.kind };
      case "unknown":
        return { t: "any" };
      case "void":
        throw new Unsupported(`${context}: void is only allowed as a Promise result`);
      case "unsupported":
        throw new Unsupported(`${context}: ${node.reason} (${node.text})`);
      case "nullable":
        throw new Unsupported(`${context}: nested null unions are not supported`);
      case "literal":
        this.#addEnum({ name: nameHint, values: node.values });
        return { t: "enum", name: nameHint };
      case "union":
        this.#addEnum({
          name: nameHint,
          values: [...new Set(node.of.flatMap((m) => this.#literalValues(m, context)))],
        });
        return { t: "enum", name: nameHint };
      case "array":
        return {
          t: "array",
          of: this.#resolveType(
            node.of.kind === "nullable" ? unsupportedNullableItem(context) : node.of,
            `${nameHint}Item`,
            `${context}[]`,
          ),
        };
      case "record":
        return {
          t: "map",
          of: this.#resolveType(
            node.of.kind === "nullable" ? unsupportedNullableItem(context) : node.of,
            `${nameHint}Value`,
            `${context}{}`,
          ),
        };
      case "object":
      case "intersection":
        return this.#struct(nameHint, this.#objectFields(node, context)!, context);
      case "ref": {
        const decl = lookup(this.#spec, node.name);
        if (!decl)
          throw new Unsupported(
            `${context}: ${node.name} is not declared in ${this.#spec.file} (or @akanjs/native/core)`,
          );
        // FileRef itself is a runtime type (AkanNativeFileRef), shared by every plugin.
        if (decl.kind === "interface" && decl.name === "FileRef" && !this.#spec.declarations.has("FileRef"))
          return { t: "struct", name: "AkanNativeFileRef" };
        if (decl.kind === "interface")
          return this.#struct(
            this.#named(decl.name),
            this.#objectFields(node, context)!,
            context,
            decl.doc,
            this.#extendsFileRef(decl.name),
          );
        if (decl.type.kind === "literal" || decl.type.kind === "union") {
          this.#addEnum({
            name: this.#named(decl.name),
            values: [...new Set(this.#literalValues(decl.type, context))],
            ...(decl.doc ? { doc: decl.doc } : {}),
          });
          return { t: "enum", name: this.#named(decl.name) };
        }
        const fields = this.#objectFields(decl.type, context);
        if (fields) return this.#struct(this.#named(decl.name), fields, context, decl.doc);
        if (decl.type.kind === "nullable")
          throw new Unsupported(`${context}: ${node.name} includes null; write \`| null\` where it is used`);
        return this.#resolveType(decl.type, this.#named(decl.name), context);
      }
    }
  }

  #struct(
    name: string,
    fields: Field[],
    context: string,
    doc?: string,
    fileRef = false,
  ): Extract<GenType, { t: "struct" }> {
    if (!this.#resolving.has(name)) {
      this.#resolving.add(name);
      const genFields = fields.map((f) => {
        if (f.name === "[index]") throw new Unsupported(`${context}: index signatures are not supported`);
        const { type, nullable } = this.resolve(f.type, `${name}${pascal(f.name)}`, `${context}.${f.name}`);
        return { name: f.name, type, optional: f.optional, nullable, ...(f.doc ? { doc: f.doc } : {}) };
      });
      this.#addStruct({
        name,
        ...(doc ? { doc } : {}),
        fields: genFields,
        ...(fileRef ? { fileRef: true as const } : {}),
      });
      this.#resolving.delete(name);
    }
    return { t: "struct", name };
  }

  /** Object-like nodes (object literal, interface, alias of one, intersection of those) as fields. */
  #objectFields(node: TypeNode, context: string): Field[] | null {
    switch (node.kind) {
      case "object":
        return node.fields;
      case "intersection": {
        const merged = new Map<string, Field>();
        for (const part of node.of) {
          const fields = this.#objectFields(part, context);
          if (!fields) {
            const why =
              part.kind === "unsupported"
                ? `${part.reason} (${part.text})`
                : part.kind === "union"
                  ? "unions of object types are not supported"
                  : `${part.kind} is not an object type`;
            throw new Unsupported(`${context}: in an intersection, ${why}`);
          }
          for (const f of fields) merged.set(f.name, f);
        }
        return [...merged.values()];
      }
      case "ref": {
        const decl = lookup(this.#spec, node.name);
        if (decl?.kind === "interface") {
          if (decl.methods.length) throw new Unsupported(`${context}: ${node.name} has methods`);
          return interfaceFields(this.#spec, decl);
        }
        if (decl?.kind === "alias") return this.#objectFields(decl.type, context);
        return null;
      }
      default:
        return null;
    }
  }

  /** The strings of a string union member: a literal or an alias of one (also nested unions). */
  #literalValues(node: TypeNode, context: string, seen = new Set<string>()): string[] {
    if (node.kind === "literal") return node.values;
    if (node.kind === "union") return node.of.flatMap((m) => this.#literalValues(m, context, seen));
    if (node.kind === "ref" && !seen.has(node.name)) {
      seen.add(node.name);
      const decl = lookup(this.#spec, node.name);
      if (decl?.kind === "alias") return this.#literalValues(decl.type, context, seen);
    }
    throw new Unsupported(
      `${context}: unions other than string literals and null are not supported (${node.kind === "ref" ? node.name : node.kind})`,
    );
  }

  #extendsFileRef(name: string, seen = new Set<string>()): boolean {
    const decl = lookup(this.#spec, name);
    if (decl?.kind !== "interface" || seen.has(name)) return false;
    seen.add(name);
    return decl.extends.some((parent) => parent === "FileRef" || this.#extendsFileRef(parent, seen));
  }

  #named(name: string): string {
    return name.startsWith(this.prefix) ? name : this.prefix + name;
  }

  #addStruct(struct: GenStruct) {
    const existing = this.#structs.get(struct.name);
    if (existing && JSON.stringify(existing.fields) !== JSON.stringify(struct.fields)) {
      throw new CliError(
        `plugin ${this.#pluginId}: two different types would both be named ${struct.name}; name one of them with an interface`,
      );
    }
    if (this.#enums.has(struct.name))
      throw new CliError(`plugin ${this.#pluginId}: ${struct.name} is both an enum and a struct`);
    this.#structs.set(struct.name, struct);
  }

  #addEnum(e: GenEnum) {
    const existing = this.#enums.get(e.name);
    if (existing && existing.values.join("|") !== e.values.join("|"))
      throw new CliError(`plugin ${this.#pluginId}: two different string unions would both be named ${e.name}`);
    if (this.#structs.has(e.name))
      throw new CliError(`plugin ${this.#pluginId}: ${e.name} is both an enum and a struct`);
    this.#enums.set(e.name, e);
  }
}

function unsupportedNullableItem(context: string): never {
  throw new Unsupported(`${context}: null items in arrays and records are not supported`);
}

const untypedMethod = (m: Method, reason: string): GenMethod => ({
  name: m.name,
  ...(m.doc ? { doc: m.doc } : {}),
  result: null,
  untyped: reason,
});

const genMethod = (types: ModelTypes, m: Method): GenMethod =>
  types.attempt(
    () => {
      const args = m.param && types.argument(m.name, m.param);
      const result =
        m.returns.kind === "void"
          ? null
          : types.resolve(m.returns, `${types.prefix}${pascal(m.name)}Result`, `${m.name}() result`);
      return { name: m.name, ...(m.doc ? { doc: m.doc } : {}), ...(args ? { args } : {}), result };
    },
    (reason) => untypedMethod(m, reason),
  );

const genEvent = (types: ModelTypes, e: Field): GenEvent => {
  const base = { name: e.name, ...(e.doc ? { doc: e.doc } : {}) };
  return types.attempt<GenEvent>(
    () => ({ ...base, ...types.resolve(e.type, `${types.prefix}${pascal(e.name)}Event`, `event ${e.name}`) }),
    (reason) => ({ ...base, type: null, nullable: true, untyped: reason }),
  );
};

/**
 * Resolves the spec's types into named structs and enums. `methods` / `events` limit the model to
 * what a platform implements (the manifest's per-platform subset).
 */
export function buildModel(
  spec: PluginSpec,
  pluginId: string,
  options: { methods?: string[]; events?: string[]; source?: string } = {},
): GenModel {
  const types = new ModelTypes(spec, pluginId);
  const wanted = (list: string[] | undefined, name: string) => !list || list.includes(name);
  const methods: GenMethod[] = [];
  const counts = new Map<string, number>();
  for (const m of spec.methods) counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
  const seen = new Set<string>();
  for (const m of spec.methods) {
    if (!wanted(options.methods, m.name) || seen.has(m.name)) continue;
    seen.add(m.name);
    methods.push(counts.get(m.name)! > 1 ? untypedMethod(m, "overloaded in the spec") : genMethod(types, m));
  }
  const events = spec.eventTypes.filter((e) => wanted(options.events, e.name)).map((e) => genEvent(types, e));
  return { pluginId, prefix: types.prefix, source: options.source ?? spec.file, ...types.sorted(), methods, events };
}

/** Methods and events whose types could not be generated, with the reason. */
export function untypedMembers(model: GenModel): string[] {
  return [
    ...model.methods.filter((m) => m.untyped).map((m) => `${m.name}: ${m.untyped}`),
    ...model.events.filter((e) => e.untyped).map((e) => `event ${e.name}: ${e.untyped}`),
  ];
}

export const header = (model: GenModel) =>
  `Generated by akan-native from ${model.source} (PL-10). Do not edit: every build rewrites it.`;
