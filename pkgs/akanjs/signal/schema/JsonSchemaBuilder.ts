import { type Cls, getNonArrayModel, ID, PrimitiveRegistry } from "akanjs/base";
import {
  type ConstantCls,
  ConstantRegistry,
  type ConstantType,
  fieldListSchema,
  FieldPlan,
  type FieldPlanEntry,
  fieldValueSchema,
} from "akanjs/constant";
import { isScalarRef } from "../../constant/refKind";
import type { SerializedArg, SerializedReturns } from "../types";

export type JsonSchema = Record<string, unknown>;

/** @internal */
export interface JsonSchemaBuilderOptions {
  /** Default `#/components/schemas/` (OpenAPI); MCP embeds each tool's models in a per-schema `$defs`. */
  refPrefix?: string;
  /** `anyOf` (default) adds a null branch; `type` merges `"null"` into a plain `type` (and its `enum`), shorter. */
  nullable?: "anyOf" | "type";
  /** `wire` (default) is the HTTP body shape; `agent` uses a primitive's `agent.schema` when it declares one. */
  face?: JsonSchemaFace;
}

/** @internal */
export type JsonSchemaFace = "wire" | "agent";

/** @internal */
export type JsonSchemaRelations = "inline" | "id" | "named";

/** @internal */
export interface JsonSchemaModelOptions {
  /**
   * Response schemas only: drops `hidden`/`secret` (stripped from every response, and on `user` the names alone
   * leak) and `visual` (stripped for AI callers, so listing it `required` would make a client refuse the result), and
   * names an enum's values without demanding one: a row stored before a value was taken out still holds it.
   * `"http"` is what every other caller is answered: a `visual` field is there, and the object is open, since the
   * answer has a `hidden` field's key with `null`.
   */
  readable?: boolean | "http";
  /** Request schemas only: drops a `resolve` field, which the server fills in and never reads from a body. */
  writable?: boolean;
  /**
   * A database-model field: `inline` (default) follows the `$ref`, `id` is what a request body carries, `named` is
   * `{ type: "object" }` with the model name. An embedded scalar always stays inline.
   */
  relations?: JsonSchemaRelations;
  /** Whether an id carries the 24-hex `pattern` (default `true`). */
  idPattern?: boolean;
  constraints?: boolean;
}

/** @internal */
export class JsonSchemaBuilder {
  readonly #refPrefix: string;
  readonly #nullableForm: "anyOf" | "type";
  readonly #face: JsonSchemaFace;
  constructor({
    refPrefix = "#/components/schemas/",
    nullable = "anyOf",
    face = "wire",
  }: JsonSchemaBuilderOptions = {}) {
    this.#refPrefix = refPrefix;
    this.#nullableForm = nullable;
    this.#face = face;
  }

  arg(arg: SerializedArg): JsonSchema {
    const schema = arg.oneOf
      ? JsonSchemaBuilder.#inlineEnum(arg.oneOf)
      : arg.enum
        ? this.#enum(arg.enum)
        : this.#ref(arg.refName, arg.modelType);
    //? A nested list's limit counts the items of every level, which `maxItems` of one level cannot say.
    const limit = arg.arrDepth === 1 && arg.maxItems !== undefined ? { maxItems: arg.maxItems } : {};
    return this.#nullable(JsonSchemaBuilder.#arrayed(schema, arg.arrDepth ?? 0, limit), !!arg.nullable);
  }

  upload(arg: SerializedArg): JsonSchema {
    const fileSchema = { type: "string", format: "binary" };
    return this.#nullable(JsonSchemaBuilder.#arrayed(fileSchema, arg.arrDepth ?? 0), !!arg.nullable);
  }

  returns(returns: SerializedReturns): JsonSchema {
    return this.#nullable(
      JsonSchemaBuilder.#arrayed(this.#ref(returns.refName, returns.modelType), returns.arrDepth ?? 0),
      !!returns.nullable,
    );
  }

  model(modelRef: ConstantCls, options: JsonSchemaModelOptions = {}): JsonSchema {
    const { readable = false, writable = false } = options;
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const entry of FieldPlan.find(modelRef)?.entries ?? []) {
      if (readable && (entry.kind === "masked" || (entry.visual && readable !== "http"))) continue;
      if (writable && entry.kind === "computed") continue;
      properties[entry.key] = this.#field(entry, options);
      if (!entry.field.nullable) required.push(entry.key);
    }
    return {
      type: "object",
      properties,
      ...(required.length ? { required } : {}),
      ...(readable === "http" ? {} : { additionalProperties: false }),
    };
  }

  allModelSchemas(options: JsonSchemaModelOptions = {}): Record<string, JsonSchema> {
    const schemas: Record<string, JsonSchema> = {};
    for (const [, database] of ConstantRegistry.database.entries()) {
      schemas[ConstantRegistry.getModelName(database.input)] = this.model(database.input, options);
      [database.object, database.full, database.light, database.insight].forEach((modelRef) => {
        schemas[ConstantRegistry.getModelName(modelRef)] = this.model(modelRef, { constraints: false, ...options });
      });
    }
    for (const [, scalar] of ConstantRegistry.scalar.entries()) {
      schemas[ConstantRegistry.getModelName(scalar.model)] = this.model(scalar.model, options);
    }
    return schemas;
  }

  /** The transitive closure of the models `seed` references, sorted by name. Pass `allSchemas` when narrowing often. */
  referencedSchemas(seed: unknown, allSchemas: Record<string, JsonSchema> = this.allModelSchemas()) {
    const referencedNames = this.collectRefNames(seed);
    const pending = [...referencedNames];
    for (let idx = 0; idx < pending.length; idx++) {
      const schemaName = pending[idx];
      if (!schemaName) continue;
      const schema = allSchemas[schemaName];
      if (!schema) continue;
      for (const nestedName of this.collectRefNames(schema)) {
        if (referencedNames.has(nestedName)) continue;
        referencedNames.add(nestedName);
        pending.push(nestedName);
      }
    }
    return Object.fromEntries(
      [...referencedNames]
        .sort((a, b) => a.localeCompare(b))
        .flatMap((name) => (allSchemas[name] ? ([[name, allSchemas[name]]] as const) : [])),
    );
  }

  collectRefNames(value: unknown): Set<string> {
    const refs = new Set<string>();
    const visit = (current: unknown) => {
      if (!current || typeof current !== "object") return;
      if (Array.isArray(current)) {
        current.forEach(visit);
        return;
      }
      const record = current as Record<string, unknown>;
      if (typeof record.$ref === "string") {
        const name = this.#refName(record.$ref);
        if (name) refs.add(name);
      }
      Object.values(record).forEach(visit);
    };
    visit(value);
    return refs;
  }

  // Prefix matching, not a RegExp: `#/$defs/` contains `$`, which a naive pattern reads as end-of-input.
  #refName(ref: string): string | undefined {
    if (!ref.startsWith(this.#refPrefix)) return undefined;
    const name = ref.slice(this.#refPrefix.length);
    return name.length ? name : undefined;
  }

  #ref(refName: string, modelType?: ConstantType): JsonSchema {
    if (!modelType) return JsonSchemaBuilder.primitive(refName, { face: this.#face });
    const modelRef = ConstantRegistry.getModelRef(refName, modelType);
    return { $ref: `${this.#refPrefix}${ConstantRegistry.getModelName(modelRef)}` };
  }

  #modelRef(modelRef: Cls, { relations = "inline", idPattern = true }: JsonSchemaModelOptions = {}): JsonSchema {
    if (isScalarRef(modelRef))
      return JsonSchemaBuilder.primitive(PrimitiveRegistry.getName(modelRef), {
        idPattern,
        face: this.#face,
      });
    if (relations !== "inline" && !ConstantRegistry.isScalar(modelRef)) {
      if (relations === "id") return JsonSchemaBuilder.primitive("ID", { idPattern });
      return { type: "object", description: ConstantRegistry.getModelName(modelRef) };
    }
    return { $ref: `${this.#refPrefix}${ConstantRegistry.getModelName(modelRef)}` };
  }

  #field(entry: FieldPlanEntry, options: JsonSchemaModelOptions): JsonSchema {
    const { field } = entry;
    const constrained = options.constraints ?? !options.readable;
    const schema = field.enum
      ? JsonSchemaBuilder.#inlineEnum([...field.enum.values], { open: options.readable === true })
      : JsonSchemaBuilder.#limited(this.#fieldRef(entry, options), constrained ? { ...fieldValueSchema(field) } : {});
    const listSchema = constrained ? { ...fieldListSchema(field) } : {};
    return this.#nullable(JsonSchemaBuilder.#arrayed(schema, entry.arrDepth, listSchema), field.nullable);
  }

  static #limited(schema: JsonSchema, limits: JsonSchema): JsonSchema {
    if (typeof schema.type !== "string") return schema;
    return { ...limits, ...schema };
  }

  #fieldRef({ field, isMap, of }: FieldPlanEntry, options: JsonSchemaModelOptions): JsonSchema {
    if (isMap) {
      const [valueRef, valueArrDepth] = getNonArrayModel(of as Cls | Cls[]);
      // `serialize` sends a map's model values whole rather than as ids, so a request schema keeps them inline.
      const valueOptions = options.relations === "id" ? { ...options, relations: "inline" as const } : options;
      return {
        type: "object",
        additionalProperties: JsonSchemaBuilder.#arrayed(this.#modelRef(valueRef, valueOptions), valueArrDepth),
      };
    }
    return this.#modelRef(field.modelRef, options);
  }

  #enum(refName: string): JsonSchema {
    const enumRef = ConstantRegistry.enum.get(refName);
    if (!enumRef) return { type: "string", "x-akan-enum": refName };
    return JsonSchemaBuilder.#inlineEnum([...enumRef.values]);
  }

  static primitive(
    refName: string,
    { idPattern = true, face = "wire" }: Pick<JsonSchemaModelOptions, "idPattern"> & { face?: JsonSchemaFace } = {},
  ): JsonSchema {
    const scalar = PrimitiveRegistry.hasName(refName) ? PrimitiveRegistry.get(refName) : null;
    const declared = (face === "agent" ? scalar?.agent?.schema : undefined) ?? scalar?.jsonSchema;
    if (!declared) return { type: "string" };
    return idPattern && scalar === ID ? { ...declared, pattern: ID.pattern } : { ...declared };
  }

  static #inlineEnum(values: unknown[], { open = false }: { open?: boolean } = {}): JsonSchema {
    return {
      type: values.every((value) => typeof value === "number") ? "number" : "string",
      ...(open ? { description: `Values today: ${values.join(", ")}.` } : { enum: values }),
    };
  }

  static #arrayed(schema: JsonSchema, arrDepth: number, listSchema: JsonSchema = {}): JsonSchema {
    let current = schema;
    for (let idx = 0; idx < arrDepth; idx++) current = { type: "array", items: current, ...listSchema };
    return current;
  }

  #nullable(schema: JsonSchema, nullable: boolean): JsonSchema {
    if (!nullable) return schema;
    // A `$ref` has no type to merge into, and an `enum` must list `null` too or it still refuses the value.
    if (this.#nullableForm === "type" && typeof schema.type === "string" && !("$ref" in schema)) {
      const merged = { ...schema, type: [schema.type, "null"] };
      return Array.isArray(schema.enum) ? { ...merged, enum: [...schema.enum, null] } : merged;
    }
    return { anyOf: [schema, { type: "null" }] };
  }
}
