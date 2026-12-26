import {
  Binary,
  ByteStream,
  CLIENT_VALUE,
  type Cls,
  DEFAULT_VALUE,
  type EnumInstance,
  FIELD_META,
  ImageResult,
  type ObjectAssign,
  type ObjectAssignKeyOfObjects,
  PURIFIED_VALUE,
  SERVER_VALUE,
} from "akanjs/base";
import { applyMixins, plainFieldsOf } from "akanjs/common";
import { defineOnce } from "../common/defineOnce";
import { CascadePaths } from "./cascadePaths";
import { ConstantDeclarationError } from "./constantDeclarationError";
import { ConstantRegistry } from "./constantRegistry";
import { dateAccessorOf, isDateSlotField } from "./dateSlot";
import {
  ConstantField,
  type ExtractFieldInfoObject,
  field,
  type FieldBuilder,
  type FieldFlags,
  type FieldInfoObject,
  type FieldInfoObjectToFieldObject,
  type FieldObject,
  type FieldResolver,
  resolve,
} from "./fieldInfo";
import { FieldObjectCache } from "./fieldObjectCache";
import { getDefault } from "./getDefault";
import { HydrationPlan } from "./hydrationPlan";
import { immerable } from "./immerable";
import { makePurify, type PurifiedModel, type PurifyFunc } from "./purify";
import { TextFieldPaths } from "./textFieldPaths";
import type { BaseInsight, BaseObject, ConstantType, DefaultOf, DefaultOfSchema, NonFunctionalKeys } from "./types";

type BaseFields = "id" | "createdAt" | "updatedAt" | "removedAt";
type OmitBase<T> = Omit<T, BaseFields>;
type MergeOwnSchemas<Models extends object[]> = ObjectAssignKeyOfObjects<Models, "_OwnSchema">;
type MergeOwnFieldObjects<Models extends object[]> = ObjectAssignKeyOfObjects<Models, "_OwnFieldObj">;
type MergeWithOwnSchemas<Models extends object[], OwnSchema extends object> = ObjectAssign<
  [MergeOwnSchemas<Models>, OwnSchema]
>;
type MergeWithOwnFieldObjects<Models extends object[], OwnFieldObj extends object> = ObjectAssign<
  [MergeOwnFieldObjects<Models>, OwnFieldObj]
>;
type BuiltSchema<BuildField extends (builder: FieldBuilder) => FieldInfoObject> = ExtractFieldInfoObject<
  ReturnType<BuildField>
>;
type BuiltFieldObject<BuildField extends (builder: FieldBuilder) => FieldInfoObject> = FieldInfoObjectToFieldObject<
  ReturnType<BuildField>
>;
type ResolvedSchema<ResolveField extends (resolve: FieldResolver) => FieldInfoObject> = ExtractFieldInfoObject<
  ReturnType<ResolveField>
>;
type ResolvedFieldObject<ResolveField extends (resolve: FieldResolver) => FieldInfoObject> =
  FieldInfoObjectToFieldObject<ReturnType<ResolveField>>;

const assertStorable = (key: string, { modelRef, of }: ConstantField) => {
  for (const unstorable of [Binary, ByteStream, ImageResult])
    if ((modelRef as unknown) === unstorable || (of as unknown) === unstorable)
      throw new ConstantDeclarationError(
        "unstorableField",
        `Field "${key}" is ${unstorable.refName}, which is not storable. Reference the File model instead.`,
      );
};

const toFieldObject = (fieldMap: FieldInfoObject): FieldObject =>
  Object.fromEntries(
    Object.entries(fieldMap).map(([key, info]) => {
      const built = info.toField() as ConstantField;
      //? The server refuses a wrong declaration: a page's bundle and the page worker's, which have this set, leave the checks out.
      if (!process.env.AKAN_BUNDLE_COMMAND) assertStorable(key, built);
      return [key, built];
    }),
  );

const linkKeys = ["children", "relations", "enums"] as const;
const collectLinks = (links: Set<unknown>, fields: FieldObject, key: (typeof linkKeys)[number]) => {
  for (const field of Object.values(fields)) {
    if (key === "enums" ? field.enum : field.isClass && field.isScalar === (key === "children"))
      links.add(key === "enums" ? field.enum : field.modelRef);
    if (field.isClass) for (const link of field.modelRef[key]) links.add(link);
  }
};

/** What the statics of a model class hold of its fields: each starts out empty and collects from the declaration. */
const collected: { [key: string]: [empty: () => object, collect: (held: any, fields: FieldObject) => unknown] } = {
  text: [() => new TextFieldPaths(), (text: TextFieldPaths, fields) => text.collect(fields)],
  //? A server alone cascades.
  ...(process.env.AKAN_BUNDLE_COMMAND
    ? {}
    : { cascade: [() => new CascadePaths(), (cascade: CascadePaths, fields: FieldObject) => cascade.collect(fields)] }),
};
for (const key of linkKeys)
  collected[key] = [() => new Set(), (links: Set<unknown>, fields) => collectLinks(links, fields, key)];

const getBaseConstantClass = (modelType: ConstantType) => {
  class BaseConstant {
    static modelType: ConstantType = modelType;
    [immerable] = true;
    constructor(obj?: Partial<unknown>) {
      HydrationPlan.of(this.constructor as ConstantCls).construct(this, obj as Record<string, unknown> | undefined);
    }
    set(obj: Partial<typeof this>) {
      HydrationPlan.of(this.constructor as ConstantCls).assign(this, obj as Record<string, unknown>);
      return this;
    }
    // Date fields live behind prototype accessors, which `JSON.stringify` alone would skip.
    toJSON() {
      return plainFieldsOf(this);
    }
  }
  return BaseConstant as unknown as ConstantCls;
};

const modelDefaults = new FieldObjectCache((fieldObj) => getDefault<unknown>(fieldObj));

interface ModelBuild {
  modelType: ConstantType;
  fields: () => FieldObject;
  extend: () => FieldObject;
  /** The library classes this one extends, the first one's field map in place. */
  libRefs?: ConstantCls[];
  cls?: ConstantCls;
  mixins?: ConstantCls[];
}

// All of `FIELD_META`, not the declared fields: `via(object, light, …, LibFull)` extends a lib model's map in place.
const defineDateAccessors = (model: ConstantCls, fieldMap: FieldObject) => {
  for (const [key, field] of Object.entries(fieldMap))
    if (isDateSlotField(field.getProps())) Object.defineProperty(model.prototype, key, dateAccessorOf(key));
};

const buildModel = ({ modelType, fields, extend, libRefs = [], cls, mixins = [] }: ModelBuild): ConstantCls => {
  let declared: FieldObject | null = null;
  const declaredFields = () => (declared ??= fields());
  const model = cls ?? getBaseConstantClass(modelType);
  // Lazy: a `default: () => getEnv()...` thunk needs the runtime env, which `akan build` has not injected.
  Object.assign(model, {
    purify: makePurify(model),
    getDefault: () => ({ ...(modelDefaults.of(model[FIELD_META]) as object) }),
  });
  if (cls) {
    FieldObjectCache.extend(cls[FIELD_META], declaredFields());
    applyMixins(cls, mixins);
    for (const [key, [, collect]] of Object.entries(collected))
      collect((cls as unknown as { [key: string]: object })[key], declaredFields());
    defineDateAccessors(cls, cls[FIELD_META]);
    cls.modelType = modelType;
    return cls;
  }
  defineOnce(model, FIELD_META, () => {
    const fieldMap = FieldObjectCache.extend(extend(), declaredFields());
    applyMixins(model, mixins);
    defineDateAccessors(model, fieldMap);
    return fieldMap;
  });
  for (const [key, [empty, collect]] of Object.entries(collected))
    defineOnce(model, key, () => {
      const held = empty();
      collect(held, declaredFields());
      return held;
    });
  //? A page names a few of an app's models, so a browser reads a declaration at its first use. The server reads every one
  //? here, where a wrong one is refused by name, and so does a class whose declaration changes a library's.
  if (typeof window === "undefined" || libRefs.length)
    for (const key of [FIELD_META, ...Object.keys(collected)])
      void (model as unknown as { [key: PropertyKey]: unknown })[key];
  return model;
};

const isModelRef = (value: unknown): value is ConstantCls =>
  typeof value === "function" && !!value.prototype && !!(value as { modelType?: ConstantType }).modelType;

export interface ConstantMethods<Schema = any> {
  set(obj: Partial<Schema>): this;
}

export interface ConstantStatics<
  Schema = any,
  OwnSchema = Schema,
  OwnFieldObj extends FieldObject = FieldObject,
  Keys extends ConstantKeyChannelMap = ConstantKeyChannels<FieldObject>,
  ModelType extends ConstantType = ConstantType,
> {
  [FIELD_META]: FieldObject;
  getDefault: () => DefaultOfSchema<Schema, Keys["relation"]>;
  purify: PurifyFunc<Schema>;
  modelType: ConstantType;
  children: Set<ConstantModelRef>;
  relations: Set<ConstantModelRef>;
  enums: Set<EnumInstance>;
  text: TextFieldPaths;
  cascade: CascadePaths;
  _OptionalKey: Keys["optional"];
  _RelationKey: Keys["relation"];
  _PrimitiveKey: Keys["primitive"];
  _ScalarKey: Keys["scalar"];
  _EnumKey: Keys["enum"];
  _MapKey: Keys["map"];
  _HiddenKey: Keys["hidden"];
  _SecretKey: Keys["secret"];
  _OwnSchema: OwnSchema;
  _OwnFieldObj: OwnFieldObj;
  _DatabaseSchema: Schema;
  _ModelType: ModelType;
  [SERVER_VALUE]: Schema;
  [CLIENT_VALUE]: Schema;
  [DEFAULT_VALUE]: DefaultOfSchema<Schema, Keys["relation"]>;
  [PURIFIED_VALUE]: PurifiedModel<Schema>;
}

/** @internal */
export interface DatabaseConstantStatics<Schema = any, FieldObj extends FieldObject = FieldObject> {
  [FIELD_META]: FieldObj;
  getDefault: () => DefaultOf<Schema>;
  purify: PurifyFunc<Schema>;
  modelType: ConstantType;
  children: Set<ConstantModelRef>;
  relations: Set<ConstantModelRef>;
  enums: Set<EnumInstance>;
  text: TextFieldPaths;
  cascade: CascadePaths;
  _DatabaseSchema: Schema;
}

export type ConstantModelRef<
  Schema = any,
  FieldObj extends FieldObject = FieldObject,
  ModelType extends ConstantType = ConstantType,
> = Cls<
  Schema,
  {
    [FIELD_META]: FieldObj;
    modelType: ModelType;
    children: Set<ConstantModelRef>;
    relations: Set<ConstantModelRef>;
    enums: Set<EnumInstance>;
    text: TextFieldPaths;
    cascade: CascadePaths;
  }
>;

export type DocumentConstantModelRef<
  Schema = any,
  FieldObj extends FieldObject = FieldObject,
  ModelType extends ConstantType = ConstantType,
  DatabaseSchema = Schema,
> = Cls<
  Schema,
  {
    [FIELD_META]: FieldObj;
    modelType: ModelType;
    _DatabaseSchema: DatabaseSchema;
    _ModelType: ModelType;
  }
>;

type KeysByFlag<FieldObj extends FieldObject, Flag extends keyof FieldFlags> = {
  [K in keyof FieldObj]: FieldObj[K] extends { readonly _flags: { readonly [F in Flag]: true } } ? K : never;
}[keyof FieldObj];
interface ConstantKeyChannelMap {
  optional: unknown;
  relation: unknown;
  primitive: unknown;
  scalar: unknown;
  enum: unknown;
  map: unknown;
  hidden: unknown;
  secret: unknown;
}
type ConstantKeyChannels<FieldObj extends FieldObject> = string extends keyof FieldObj
  ? { [Channel in keyof ConstantKeyChannelMap]: never }
  : {
      optional: KeysByFlag<FieldObj, "nullable">;
      relation: KeysByFlag<FieldObj, "relation">;
      primitive: KeysByFlag<FieldObj, "primitive">;
      scalar: KeysByFlag<FieldObj, "scalar">;
      enum: KeysByFlag<FieldObj, "enum">;
      map: KeysByFlag<FieldObj, "map">;
      hidden: KeysByFlag<FieldObj, "hidden">;
      secret: KeysByFlag<FieldObj, "secret">;
    };

export type ConstantCls<
  Schema = any,
  FieldObj extends FieldObject = FieldObject,
  OwnSchema = Schema,
  OwnFieldObj extends FieldObject = FieldObj,
  ModelType extends ConstantType = ConstantType,
> = (new (obj?: Partial<Schema>) => Schema & ConstantMethods<Schema>) &
  ConstantStatics<Schema, OwnSchema, OwnFieldObj, ConstantKeyChannels<FieldObj>, ModelType>;

declare global {
  // Lets `Date`, `String`, `Boolean` and `Map` type-check where a constant model class is expected.
  interface DateConstructor extends DatabaseConstantStatics<unknown> {}
  interface StringConstructor extends DatabaseConstantStatics<unknown> {}
  interface BooleanConstructor extends DatabaseConstantStatics<unknown> {}
  interface MapConstructor extends DatabaseConstantStatics<unknown> {}
}

export function via<
  Obj extends BaseObject,
  ObjFieldObj extends FieldObject,
  K extends NonFunctionalKeys<OmitBase<Obj>>,
  ResolveField extends (resolve: FieldResolver) => FieldInfoObject,
  LightModels extends Cls[],
  _DirectSchema extends object = ObjectAssign<[Pick<Obj, K> & BaseObject, ResolvedSchema<ResolveField>]>,
  _Schema extends object = MergeWithOwnSchemas<LightModels, _DirectSchema>,
  _DirectFieldObj extends FieldObject = ObjectAssign<
    [Pick<ObjFieldObj, K & keyof ObjFieldObj>, ResolvedFieldObject<ResolveField>]
  >,
  _FieldObj extends FieldObject = MergeWithOwnFieldObjects<LightModels, _DirectFieldObj> & FieldObject,
>(
  modelRef: Cls<Obj, { [FIELD_META]: ObjFieldObj }>,
  fields: readonly K[],
  resolveField: ResolveField,
  ...lightModelRefs: LightModels
): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "light">;

export function via<
  BuildField extends (builder: FieldBuilder) => FieldInfoObject,
  _DirectSchema extends object = BuiltSchema<BuildField>,
  _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>,
>(
  buildField: BuildField,
): ConstantCls<_DirectSchema, _DirectFieldObj, _DirectSchema, _DirectFieldObj, "input" | "scalar">;

export function via<
  BuildField extends (builder: FieldBuilder) => FieldInfoObject,
  FirstInput extends Cls,
  Inputs extends Cls[],
  _DirectSchema extends object = BuiltSchema<BuildField>,
  _InputRefs extends Cls[] = [FirstInput, ...Inputs],
  _Schema extends object = MergeWithOwnSchemas<_InputRefs, _DirectSchema>,
  _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>,
  _FieldObj extends FieldObject = MergeWithOwnFieldObjects<_InputRefs, _DirectFieldObj> & FieldObject,
>(
  buildField: BuildField,
  firstExtendInputRef: FirstInput,
  ...extendInputRefs: Inputs
): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "input">;

export function via<
  Full extends BaseObject,
  BuildField extends (builder: FieldBuilder) => FieldInfoObject,
  Insights extends Cls[],
  _DirectSchema extends object = ObjectAssign<[BaseInsight, BuiltSchema<BuildField>]>,
  _Schema extends object = MergeWithOwnSchemas<Insights, _DirectSchema>,
  _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>,
  _FieldObj extends FieldObject = MergeWithOwnFieldObjects<Insights, _DirectFieldObj> & FieldObject,
>(
  modelRef: Cls<Full>,
  buildField: BuildField,
  ...extendInsightRefs: Insights
): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "insight">;

export function via<
  Input,
  InputFieldObj extends FieldObject,
  BuildField extends (builder: FieldBuilder) => FieldInfoObject,
  ObjectModels extends Cls[],
  _DirectSchema extends object = ObjectAssign<[Input & object, BaseObject, BuiltSchema<BuildField>]>,
  _Schema extends object = MergeWithOwnSchemas<ObjectModels, _DirectSchema>,
  _DirectFieldObj extends FieldObject = ObjectAssign<[InputFieldObj, BuiltFieldObject<BuildField>]>,
  _FieldObj extends FieldObject = MergeWithOwnFieldObjects<ObjectModels, _DirectFieldObj> & FieldObject,
>(
  inputRef: Cls<Input, { [FIELD_META]: InputFieldObj }>,
  buildField: BuildField,
  ...extendObjectRefs: ObjectModels
): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "object">;

export function via<
  Obj,
  ObjFieldObj extends FieldObject,
  Light,
  LightFieldObj extends FieldObject,
  ResolveField extends (resolve: FieldResolver) => FieldInfoObject,
  FullModels extends Cls[],
  _DirectSchema extends object = ObjectAssign<[Obj & object, Light & object, ResolvedSchema<ResolveField>]>,
  _Schema extends object = MergeWithOwnSchemas<FullModels, _DirectSchema>,
  _DirectFieldObj extends FieldObject = ObjectAssign<[ObjFieldObj, LightFieldObj, ResolvedFieldObject<ResolveField>]>,
  _FieldObj extends FieldObject = MergeWithOwnFieldObjects<FullModels, _DirectFieldObj> & FieldObject,
>(
  objectRef: Cls<Obj, { [FIELD_META]: ObjFieldObj }>,
  lightModelRef: Cls<Light, { [FIELD_META]: LightFieldObj }>,
  resolveField: ResolveField,
  ...fullModelRefs: FullModels
): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "full">;

export function via(
  first: Cls | ((builder: FieldBuilder) => FieldInfoObject),
  second?: Cls | readonly unknown[] | ((builder: FieldBuilder) => FieldInfoObject),
  third?: Cls | ((resolve: FieldResolver) => FieldInfoObject),
  ...extendRefs: Cls[]
): any {
  const libRefs = extendRefs as ConstantCls[];
  type Builder = (builder: FieldBuilder) => FieldInfoObject;
  type Resolver = (resolve: FieldResolver) => FieldInfoObject;
  if (!isModelRef(first)) {
    const libRef = second as ConstantCls | undefined;
    return buildModel({
      modelType: "scalar",
      fields: () => toFieldObject((first as Builder)(field)),
      extend: () => libRef?.[FIELD_META] ?? {},
      libRefs: libRef ? [libRef] : [],
    });
  }
  if (Array.isArray(second)) {
    const picked = second as string[];
    return buildModel({
      modelType: "light",
      fields: () => ({
        ...toFieldObject((third as Resolver)(resolve)),
        ...Object.fromEntries(picked.map((key) => [key, first[FIELD_META][key] as ConstantField])),
      }),
      extend: () => libRefs[0]?.[FIELD_META] ?? ConstantField.getBaseModelField(),
      libRefs,
      mixins: libRefs,
    });
  }
  if (isModelRef(second)) {
    const fullRef = buildModel({
      modelType: "full",
      fields: () => ({
        ...first[FIELD_META],
        ...second[FIELD_META],
        ...toFieldObject((third as Resolver)(resolve)),
      }),
      extend: () => ConstantField.getBaseModelField(),
      cls: libRefs.at(0),
      mixins: [first, second, ...libRefs],
    });
    for (const libFullRef of libRefs) applyMixins(libFullRef, [first, second]);
    return fullRef;
  }
  const libRef = third as ConstantCls | undefined;
  const declaredFields = () => toFieldObject((second as Builder)(field));
  if (ConstantRegistry.isScalar(first))
    return buildModel({
      modelType: "object",
      fields: () => ({ ...first[FIELD_META], ...declaredFields() }),
      extend: () => libRef?.[FIELD_META] ?? ConstantField.getBaseModelField(),
      libRefs: libRef ? [libRef] : [],
    });
  if (ConstantRegistry.isFull(first))
    return buildModel({
      modelType: "insight",
      fields: declaredFields,
      extend: () => libRef?.[FIELD_META] ?? ConstantField.getBaseInsightField(),
      libRefs: libRef ? [libRef] : [],
    });
  throw new ConstantDeclarationError(
    "invalidModelArgs",
    `Invalid modelRef args ${first} ${second as Cls} ${extendRefs.join(", ")}`,
  );
}
