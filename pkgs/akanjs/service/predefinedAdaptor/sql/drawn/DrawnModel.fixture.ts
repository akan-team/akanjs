import { dayjs, enumOf, FIELD_META, Float, ID, Int } from "akanjs/base";
import {
  type ConstantFieldTypeInput,
  type ConstantModel,
  ConstantRegistry,
  type FieldBuilder,
  type FieldInfoObject,
  via,
} from "akanjs/constant";
import {
  by,
  type DatabaseModel,
  DatabaseRegistry,
  DocumentQueryEvaluator,
  type DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { modelSchemaOf } from "../../../../server/resolver/modelSchema";
import type { SqlDriver } from "../../../../test/conformance";
import { SqlDocumentStore } from "../SqlDocumentStore";
import { DateSpoiler } from "./DateSpoiler.fixture";
import type { DrawnCase, DrawnField, DrawnFields, DrawnSort, Plain, PlainObject } from "./drawnCase.fixture";
import { DrawnQueries } from "./DrawnQueries.fixture";

const plainKinds = { String, Int, Float, Boolean, Date, ID } as const;

class OwnerInput extends via((f) => ({ name: f(String) })) {}
class OwnerObject extends via(OwnerInput, () => ({})) {}
class OwnerLight extends via(OwnerObject, ["name"] as const, () => ({})) {}
class OwnerFull extends via(OwnerObject, OwnerLight, () => ({})) {}
class OwnerInsight extends via(OwnerFull, () => ({})) {}
ConstantRegistry.buildModel("drawnOwner", OwnerInput, OwnerObject, OwnerFull, OwnerLight, OwnerInsight, {
  OwnerInput,
  OwnerObject,
  OwnerFull,
  OwnerLight,
  OwnerInsight,
});

/** The table of a drawn case, declared as a module's constant and document files would. */
export class DrawnModel {
  static readonly enumValues = ["low", "mid", "high"] as const;
  static readonly #classes = new WeakMap<DrawnFields, new (value: object) => object>();
  static #built = 0;
  readonly refName = `drawn${process.pid}x${DrawnModel.#built++}`;
  readonly #case: DrawnCase;
  #declared: { constant: ConstantModel; database: DatabaseModel } | null = null;

  /** Those the light model answers a list with: one with a relation in it is never written straight from the rows. */
  readonly light: string[];

  constructor(drawn: DrawnCase) {
    this.#case = drawn;
    this.light = Object.keys(drawn.fields).filter((name) => drawn.fields[name]?.kind !== "Relation");
  }

  static given(value: Plain | undefined, field: DrawnField | undefined): unknown {
    if (value === null || value === undefined || !field) return value;
    if (field.many === "list") {
      const { many: _many, ...each } = field;
      return Array.isArray(value) ? value.map((item) => DrawnModel.given(item, each)) : DrawnModel.given(value, each);
    }
    if (field.many === "map" && typeof value === "object" && !Array.isArray(value)) {
      const { many: _many, ...each } = field;
      return new Map(Object.entries(value).map(([key, item]) => [key, DrawnModel.given(item, each)]));
    }
    if (field.kind === "Date" && value === DateSpoiler.invalidDate) return dayjs(Number.NaN);
    if (field.kind === "Date" && typeof value === "number") return dayjs(value);
    if (field.kind !== "Object" || !field.fields || typeof value !== "object" || Array.isArray(value)) return value;
    const given = DrawnModel.givenAll(value, field.fields);
    const Embedded = DrawnModel.#classes.get(field.fields);
    //? A class fills in what a value leaves out, which an update stores as it is given.
    return Embedded && DrawnModel.#isWhole(value, field) ? new Embedded(given) : given;
  }

  static #isWhole(value: Plain | undefined, { many, kind, fields = {} }: DrawnField): boolean {
    if (kind !== "Object" || value === null || typeof value !== "object") return value !== undefined;
    if (many) return Object.values(value).every((item) => DrawnModel.#isWhole(item, { kind, fields }));
    return Object.entries(fields).every(([key, field]) => DrawnModel.#isWhole((value as PlainObject)[key], field));
  }

  static givenAll(values: PlainObject, fields: DrawnFields): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, DrawnModel.given(value, fields[key])]),
    );
  }

  #fieldInfos(f: FieldBuilder, fields: DrawnFields, name: string): FieldInfoObject {
    return Object.fromEntries(
      Object.entries(fields).map(([key, field]) => {
        const type = this.#typeOf(field, `${name}${key[0]?.toUpperCase()}${key.slice(1)}`);
        const option: Record<string, unknown> = {};
        if (field.many === "map") option.of = type;
        if (field.default !== undefined)
          option.default =
            typeof field.default === "object" || field.kind === "Date"
              ? () => DrawnModel.given(field.default, field)
              : field.default;
        if (field.text) option.text = field.text;
        const declared = (field.many === "list" ? [type] : field.many === "map" ? Map : type) as ConstantFieldTypeInput;
        const info = field.secret ? f.secret(declared, option) : f(declared, option);
        return [key, field.optional ? info.optional() : info];
      }),
    ) as FieldInfoObject;
  }

  #typeOf(field: DrawnField, name: string): unknown {
    if (field.kind === "Enum") return class extends enumOf(name, DrawnModel.enumValues) {};
    if (field.kind === "Relation") return OwnerLight;
    if (field.kind !== "Object") return plainKinds[field.kind];
    class Embedded extends via((f) => this.#fieldInfos(f, field.fields ?? {}, name)) {}
    ConstantRegistry.buildScalar(name, Embedded, { [name]: Embedded });
    if (field.fields) DrawnModel.#classes.delete(field.fields);
    if (this.#case.instances && field.fields) DrawnModel.#classes.set(field.fields, Embedded as never);
    return Embedded;
  }

  #declare() {
    const { fields, indexes, insight, sorts } = this.#case;
    const { refName } = this;
    class Input extends via((f) => this.#fieldInfos(f, fields, refName) as Record<never, never>) {}
    class Obj extends via(Input, () => ({})) {}
    class Light extends via(Obj, this.light as never[], () => ({})) {}
    class Full extends via(Obj, Light, () => ({})) {}
    class Insight extends via(Full, (f) =>
      Object.fromEntries(
        insight.map(({ sum, where }, idx) => [
          `number${idx}`,
          f(Float, {
            default: 0,
            accumulate: { ...(sum ? { $sum: sum } : {}), ...DrawnQueries.objectOf(where, fields) },
          }),
        ]),
      ),
    ) {}
    const constant = ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {
      [`${refName}Input`]: Input,
      [`${refName}Object`]: Obj,
      [`${refName}Full`]: Full,
      [`${refName}Light`]: Light,
      [`${refName}Insight`]: Insight,
    });
    class Filter extends from(Full, () => ({
      query: {},
      sort: Object.fromEntries(sorts.map((sort, idx) => [`sort${idx}`, DrawnModel.sortOf(sort)])),
    })) {}
    class Doc extends by(Full) {}
    class Model extends into(Doc, Filter, constant as never, () => ({})) {
      static override _onSchema(schema: DocumentSchema) {
        for (const { fields: indexed, unique, where } of indexes)
          schema.index(indexed, { unique, ...(where ? { where: DrawnQueries.objectOf(where, fields) } : {}) });
      }
    }
    const database = DatabaseRegistry.buildModel(refName, Input as never, Doc, Model, Obj, Insight as never, Filter);
    return { constant: constant as unknown as ConstantModel, database: database as unknown as DatabaseModel };
  }

  static sortOf(sort: DrawnSort): Record<string, 1 | -1> {
    return Object.fromEntries(sort);
  }

  async open(driver: SqlDriver) {
    this.#declared ??= this.#declare();
    const { constant, database } = this.#declared;
    const schema = modelSchemaOf(constant, database);
    const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
    await store.ensure();
    return { store, light: constant.light, evaluator: new DocumentQueryEvaluator(database.doc[FIELD_META]) };
  }
}
