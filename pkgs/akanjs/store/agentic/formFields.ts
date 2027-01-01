import { type Cls, FIELD_META, ID, PrimitiveRegistry } from "akanjs/base";
import { capitalize, formSetterNames, isRecord } from "akanjs/common";
import { type ConstantField, ConstantRegistry, type ParamFieldType } from "akanjs/constant";
import type { JsonSchema } from "use-agentic";
import { AgentToolError } from "./agentToolError";
import { StToolBuilder } from "./StToolBuilder";

export interface FormFieldRef {
  refName: string;
  key: string;
  field: ConstantField;
}

const baseFields = new Set(["id", "createdAt", "updatedAt", "removedAt"]);
const MAX_DEPTH = 4;

export class FormFields {
  static #index = new Map<string, FormFieldRef>();
  //? A model registers when a page first loads it, after the index may have been built.
  static #indexedModels = 0;

  static ref(action: string): FormFieldRef | null {
    if (FormFields.#indexedModels !== ConstantRegistry.database.size) {
      FormFields.#index = FormFields.#buildIndex();
      FormFields.#indexedModels = ConstantRegistry.database.size;
    }
    return FormFields.#index.get(action) ?? null;
  }

  static #buildIndex() {
    const index = new Map<string, FormFieldRef>();
    for (const refName of ConstantRegistry.database.keys()) {
      const className = capitalize(refName);
      for (const [key, field] of Object.entries(ConstantRegistry.getDatabase(refName).full[FIELD_META]))
        index.set(formSetterNames(className, key).setFieldOnModel, { refName, key, field });
    }
    return index;
  }

  static patchable(refName: string): { key: string; action: string; field: ConstantField; schema: JsonSchema }[] {
    const className = capitalize(refName);
    const model = ConstantRegistry.getDatabase(refName);
    const inputFields = model.input[FIELD_META];
    return Object.entries(model.full[FIELD_META])
      .filter(([key]) => key in inputFields && !baseFields.has(key))
      .flatMap(([key, field]) => {
        const schema = FormFields.schema(field);
        return schema ? [{ key, action: formSetterNames(className, key).setFieldOnModel, field, schema }] : [];
      });
  }

  /** Null for a relation (picked, never typed) and for hidden/secret/resolve, whose writer would bypass the mask. */
  static schema(field: ConstantField, depth = 0): JsonSchema | null {
    if (field.fieldType !== "property" || depth > MAX_DEPTH) return null;
    const leaf = FormFields.#leafSchema(field, depth);
    if (!leaf) return null;
    let schema = leaf;
    for (let arr = 0; arr < field.arrDepth; arr += 1) schema = { type: "array", items: schema };
    return schema;
  }

  static #leafSchema(field: ConstantField, depth: number): JsonSchema | null {
    const modelRef = field.modelRef;
    if (field.enum) return StToolBuilder.schemaOf(field.enum);
    if (modelRef === Map) {
      const value = field.of ? FormFields.#ofSchema(field) : null;
      return value ? { type: "object", additionalProperties: value } : null;
    }
    if (PrimitiveRegistry.has(modelRef)) {
      // Only its own editor may write it — it can refuse a lossy rewrite a setter here would take around it.
      if (PrimitiveRegistry.agentOf(modelRef)) return null;
      try {
        return StToolBuilder.schemaOf(modelRef as unknown as ParamFieldType);
      } catch {
        // `Any` and `Upload` have no shape to publish; the same refusal the MCP surface makes for them.
        return null;
      }
    }
    if (!ConstantRegistry.isScalar(modelRef)) return null;
    return FormFields.#objectSchema(modelRef, depth);
  }

  static #ofSchema(field: ConstantField): JsonSchema | null {
    if (PrimitiveRegistry.agentOf(field.of)) return null;
    try {
      return StToolBuilder.schemaOf(field.of as unknown as ParamFieldType);
    } catch {
      return null;
    }
  }

  static #objectSchema(modelRef: Cls, depth: number): JsonSchema | null {
    const entries = Object.entries(
      (modelRef as unknown as { [key: symbol]: unknown })[FIELD_META] as {
        [key: string]: ConstantField;
      },
    ).flatMap(([key, inner]) => {
      const schema = FormFields.schema(inner, depth + 1);
      return schema ? [[key, schema] as const] : [];
    });
    if (!entries.length) return null;
    return { type: "object", properties: Object.fromEntries(entries), additionalProperties: false };
  }

  /** Throws on a bad value: nothing on the wire enforces the published schema, `additionalProperties` included. */
  static checked(action: string, path: string, field: ConstantField, value: unknown, depth = 0): unknown {
    if (value === null) {
      if (!field.nullable) throw new AgentToolError("nullNotAllowed", `"${path}" of ${action} does not take null.`);
      return null;
    }
    if (field.arrDepth > 0) return FormFields.#checkedArray(action, path, field, value, depth);
    const modelRef = field.modelRef;
    if (modelRef === Map) return FormFields.#checkedMap(action, path, field, value);
    if (field.enum || PrimitiveRegistry.has(modelRef))
      return FormFields.#checkedLeaf(action, path, (field.enum ?? modelRef) as ParamFieldType, value);
    return FormFields.#checkedObject(action, path, modelRef, value, depth);
  }

  //? Only a form's field: an `st.tool` may name rows of its own by an `ID`. The empty one clears the field.
  static #checkedLeaf(action: string, path: string, type: ParamFieldType, value: unknown): unknown {
    const checked = StToolBuilder.checkedValue(action, path, type, value);
    if (type === ID && checked !== "" && !ID.validate(checked as string))
      throw new AgentToolError(
        "invalidArgument",
        `Argument "${path}" of ${action} must be the id of a record: 24 hexadecimal characters, never its name.`,
      );
    return checked;
  }

  static #checkedArray(action: string, path: string, field: ConstantField, value: unknown, depth: number) {
    if (!Array.isArray(value)) throw new AgentToolError("invalidArgument", `"${path}" of ${action} must be an array.`);
    const inner = Object.assign(Object.create(Object.getPrototypeOf(field) as object), field, {
      arrDepth: field.arrDepth - 1,
      nullable: false,
    }) as ConstantField;
    return value.map((item, idx) => FormFields.checked(action, `${path}[${idx}]`, inner, item, depth));
  }

  static #checkedMap(action: string, path: string, field: ConstantField, value: unknown) {
    if (!isRecord(value)) throw new AgentToolError("invalidArgument", `"${path}" of ${action} must be an object.`);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        FormFields.#checkedLeaf(action, `${path}.${key}`, field.of as unknown as ParamFieldType, item),
      ]),
    );
  }

  static #checkedObject(action: string, path: string, modelRef: Cls, value: unknown, depth: number) {
    if (!isRecord(value)) throw new AgentToolError("invalidArgument", `"${path}" of ${action} must be an object.`);
    const fields = (modelRef as unknown as { [key: symbol]: unknown })[FIELD_META] as {
      [key: string]: ConstantField;
    };
    const entries = Object.entries(value).map(([key, item]) => {
      const inner = fields[key];
      if (!inner || !FormFields.schema(inner, depth + 1))
        throw new AgentToolError("unknownField", `"${path}" of ${action} has no field "${key}".`);
      return [key, FormFields.checked(action, `${path}.${key}`, inner, item, depth + 1)] as const;
    });
    return Object.fromEntries(entries);
  }

  /** Shared by both picker hooks on purpose, so a model that learned it on one field spells it the same on the next. */
  static optionsToolName(refName: string, key: string): string {
    return `load${capitalize(key)}OptionsOn${capitalize(refName)}`;
  }

  /** The database model a relation field points at, else null. */
  static relationOf(field: ConstantField): string | null {
    const modelRef = field.modelRef;
    if (field.fieldType !== "property" || field.enum || !modelRef || PrimitiveRegistry.has(modelRef)) return null;
    const refName = ConstantRegistry.getRefName(modelRef, { allowEmpty: true });
    return refName && ConstantRegistry.database.has(refName) ? refName : null;
  }

  /** A field no annotated control can ever name: its rows are written through `writeOn<Model>(path, value)`. */
  static isComposite(field: ConstantField) {
    return field.arrDepth > 0 || field.modelRef === Map || !!FormFields.#scalarModel(field);
  }

  /** The embedded model of an array field's rows, else null — relation and primitive arrays included. */
  static rowModelOf(field: ConstantField) {
    return field.arrDepth > 0 ? FormFields.#scalarModel(field) : null;
  }

  static #scalarModel(field: ConstantField) {
    const modelRef = field.modelRef as Cls;
    if (field.enum || PrimitiveRegistry.has(modelRef)) return null;
    return ConstantRegistry.isScalar(modelRef) ? modelRef : null;
  }
}
