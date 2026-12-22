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

const toFieldObject = (fieldMap: FieldInfoObject): FieldObject =>
  Object.fromEntries(Object.entries(fieldMap).map(([key, field]) => [key, field.toField()]));

const getBaseConstantClass = (field: FieldObject, modelType: ConstantType) => {
  class BaseConstant {
    static readonly [FIELD_META]: FieldObject = field;
    static modelType: ConstantType = modelType;
    static text: TextFieldPaths = new TextFieldPaths();
    static cascade: CascadePaths = new CascadePaths();
    static children: Set<ConstantModelRef> = new Set();
    static relations: Set<ConstantModelRef> = new Set();
    static enums: Set<EnumInstance> = new Set();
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

interface ModelBuild {
  modelType: ConstantType;
  fields: FieldObject;
  extend: FieldObject;
  cls?: ConstantCls;
  mixins?: ConstantCls[];
}

const buildModel = ({ modelType, fields, extend, cls, mixins = [] }: ModelBuild): ConstantCls => {
  const fieldObject = FieldObjectCache.extend(extend, fields);
  const modelRef = cls ?? getBaseConstantClass(fieldObject, modelType);
  applyMixins(modelRef, mixins);
  applyConstantStatics(modelRef, fields);
  modelRef.modelType = modelType;
  return modelRef;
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

const modelDefaults = new FieldObjectCache((fieldObj) => getDefault<unknown>(fieldObj));

const applyConstantStatics = <Model>(model: ConstantCls<Model>, fieldMap: FieldObject): ConstantCls<Model> => {
  // Lazy: a `default: () => getEnv()...` thunk needs the runtime env, which `akan build` has not injected.
  Object.assign(model, {
    purify: makePurify(model),
    getDefault: () => ({ ...(modelDefaults.of(model[FIELD_META]) as DefaultOf<Model>) }),
  });
  Object.entries(fieldMap).forEach(([key, field]) => {
    for (const unstorable of [Binary, ByteStream, ImageResult])
      if ((field.modelRef as unknown) === unstorable || (field.of as unknown) === unstorable)
        throw new ConstantDeclarationError(
          "unstorableField",
          `Field "${key}" is ${unstorable.refName}, which is not storable. Reference the File model instead.`,
        );
    if (field.enum) model.enums.add(field.enum);
    if (!field.isClass) return;
    if (field.isScalar) model.children.add(field.modelRef);
    else model.relations.add(field.modelRef);
    for (const child of field.modelRef.children) model.children.add(child);
    for (const childEnum of field.modelRef.enums) model.enums.add(childEnum);
    for (const relation of field.modelRef.relations) model.relations.add(relation);
  });
  model.text.collect(fieldMap);
  model.cascade.collect(fieldMap);
  // All of `FIELD_META`, not `fieldMap`: `fullModelOf` extends a lib model's map in place with the app's fields.
  for (const [key, field] of Object.entries(model[FIELD_META]))
    if (isDateSlotField(field.getProps())) Object.defineProperty(model.prototype, key, dateAccessorOf(key));
  return model as unknown as ConstantCls<Model>;
};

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
  if (!isModelRef(first)) {
    const fields = toFieldObject((first as (builder: FieldBuilder) => FieldInfoObject)(field));
    return buildModel({ modelType: "scalar", fields, extend: (second as ConstantCls | undefined)?.[FIELD_META] ?? {} });
  }
  if (Array.isArray(second)) {
    const picked = (second as string[]).map((key) => [key, first[FIELD_META][key] as ConstantField]);
    const fields = {
      ...toFieldObject((third as (resolve: FieldResolver) => FieldInfoObject)(resolve)),
      ...Object.fromEntries(picked),
    };
    const extend = libRefs[0]?.[FIELD_META] ?? ConstantField.getBaseModelField();
    return buildModel({ modelType: "light", fields, extend, mixins: libRefs });
  }
  if (isModelRef(second)) {
    const fields = {
      ...first[FIELD_META],
      ...second[FIELD_META],
      ...toFieldObject((third as (resolve: FieldResolver) => FieldInfoObject)(resolve)),
    };
    const libFull = libRefs.at(0);
    const extend = libFull?.[FIELD_META] ?? ConstantField.getBaseModelField();
    const fullRef = buildModel({
      modelType: "full",
      fields,
      extend,
      cls: libFull,
      mixins: [first, second, ...libRefs],
    });
    for (const libFullRef of libRefs) applyMixins(libFullRef, [first, second]);
    return fullRef;
  }
  const fieldMap = toFieldObject((second as (builder: FieldBuilder) => FieldInfoObject)(field));
  const libRef = third as ConstantCls | undefined;
  if (ConstantRegistry.isScalar(first)) {
    const extend = libRef?.[FIELD_META] ?? ConstantField.getBaseModelField();
    return buildModel({ modelType: "object", fields: { ...first[FIELD_META], ...fieldMap }, extend });
  }
  if (ConstantRegistry.isFull(first)) {
    const extend = libRef?.[FIELD_META] ?? ConstantField.getBaseInsightField();
    return buildModel({ modelType: "insight", fields: fieldMap, extend });
  }
  throw new ConstantDeclarationError(
    "invalidModelArgs",
    `Invalid modelRef args ${first} ${second as Cls} ${extendRefs.join(", ")}`,
  );
}
