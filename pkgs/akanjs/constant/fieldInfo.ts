import {
  type Any,
  arraiedModel,
  CLIENT_VALUE,
  type Cls,
  type Dayjs,
  type EnumInstance,
  type Float,
  getNonArrayModel,
  ID,
  Int,
  isEnum,
  PrimitiveRegistry,
  type PrimitiveScalar,
  SERVER_VALUE,
  type SingleValue,
  type UnCls,
} from "akanjs/base";
import type { CascadeAction } from "./cascadePaths";
import { ConstantDeclarationError } from "./constantDeclarationError";
import type { TextFieldRole } from "./textFieldPaths";
import type { BaseObject } from "./types";
import type { ConstantModelRef } from "./via";

//? A test's fake clock can replace the global `Date` before a file that loads later declares a field with it.
const registeredRef = <Ref>(ref: Ref): Ref =>
  (ref as unknown) === Date ? (PrimitiveRegistry.get("Date") as Ref) : ref;

export type ParamFieldType =
  | (typeof PrimitiveScalar & {
      [CLIENT_VALUE]: string | number | boolean | Dayjs;
    })
  | EnumInstance<string, any>;

// eslint-disable-next-line typescript/no-explicit-any -- enum values can be arbitrary string/number literal unions.
type ConstantFieldEnumType = EnumInstance<string, any>;
export type ConstantFieldType = typeof PrimitiveScalar | ConstantModelRef | MapConstructor | ConstantFieldEnumType;
export type ConstantFieldTypeInput =
  | ConstantFieldType
  | ConstantFieldType[]
  | ConstantFieldType[][]
  | ConstantFieldType[][][];

export type FieldToValue<Field, MapValue = any> = Field extends null
  ? FieldToValue<Exclude<Field, null>> | null
  : Field extends MapConstructor
    ? Map<string, FieldToValue<MapValue>>
    : Field extends (infer F)[]
      ? FieldToValue<F>[]
      : Field extends typeof PrimitiveScalar | StringConstructor | BooleanConstructor | DateConstructor
        ? Field[typeof SERVER_VALUE]
        : Field extends ConstantModelRef
          ? UnCls<Field>
          : Field extends { [SERVER_VALUE]: infer V }
            ? V
            : Field extends Cls
              ? UnCls<Field>
              : never;
type AnyFieldInfo = FieldInfo<any, ConstantFieldTypeInput | null, any, any>;
export interface FieldInfoObject {
  [key: string]: AnyFieldInfo;
}
export type ExtractFieldInfoObject<Obj extends FieldInfoObject> = {
  [K in keyof Obj]: unknown extends Obj[K]["explicitType"]
    ? FieldToValue<Obj[K]["value"], Obj[K]["mapValue"]>
    : Obj[K]["explicitType"];
};
type FieldKindSource<Value> = NonNullable<SingleValue<Value>>;
type IsNullableValue<Value> = null extends Value ? true : false;
type FieldInfoValue<Value, ExplicitType, MapValue> = unknown extends ExplicitType
  ? FieldToValue<Value, MapValue>
  : ExplicitType;

export type ConstantFieldKind = "property" | "hidden" | "secret" | "resolve";

export interface FieldFlags {
  nullable: boolean;
  relation: boolean;
  enum: boolean;
  primitive: boolean;
  scalar: boolean;
  map: boolean;
  hidden: boolean;
  secret: boolean;
}
type IsRelationSource<Source> = UnCls<Source> extends BaseObject ? true : false;
type IsEnumSource<Source> = Source extends EnumInstance<string, any> ? true : false;
type IsPrimitiveSource<Source> = Source extends typeof PrimitiveScalar ? true : false;
type IsMapSource<Source> = Source extends MapConstructor ? true : false;
type IsScalarKind<Relation, Enum, Primitive, IsMap> = Relation extends true
  ? false
  : Enum extends true
    ? false
    : Primitive extends true
      ? false
      : IsMap extends true
        ? false
        : true;
type IsKind<FieldType, Kind extends ConstantFieldKind> = FieldType extends Kind ? true : false;
type FieldFlagsOf<FieldType, Value, Nullable extends boolean, Source = FieldKindSource<Value>> = {
  nullable: Nullable;
  relation: IsRelationSource<Source>;
  enum: IsEnumSource<Source>;
  primitive: IsPrimitiveSource<Source>;
  scalar: IsScalarKind<IsRelationSource<Source>, IsEnumSource<Source>, IsPrimitiveSource<Source>, IsMapSource<Source>>;
  map: IsMapSource<Source>;
  hidden: IsKind<FieldType, "hidden">;
  secret: IsKind<FieldType, "secret">;
};

interface FieldOptionCore<FieldValue, MapValue> {
  ref?: string;
  refPath?: string;
  refType?: "child" | "parent" | "relation";
  type?: FieldPreset;
  min?: number;
  max?: number;
  enum?: EnumInstance;
  minlength?: number;
  maxlength?: number;
  accumulate?: any;
  example?: FieldValue;
  of?: MapValue; // for Map type fields
  validate?: (value: FieldValue, model: any) => boolean;
  text?: TextFieldRole;
  cascade?: CascadeAction;
}
interface FieldOptionDefaults<FieldType, FieldValue, Metadata, Nullable extends boolean = boolean> {
  nullable: Nullable;
  default: FieldValue | ((doc: { id: string }) => FieldValue);
  fieldType: FieldType;
  immutable: boolean;
  select: boolean;
  /** Stripped from every AI-facing read (in-page agent, MCP) and untouched everywhere else: cost, not secrecy. */
  visual: boolean;
  meta: Metadata;
}
export interface ConstantFieldProps<
  FieldType extends ConstantFieldKind = ConstantFieldKind,
  FieldValue = any,
  MapValue = any,
  Metadata = { [key: string]: any },
>
  extends FieldOptionCore<FieldValue, MapValue>, Partial<FieldOptionDefaults<FieldType, FieldValue, Metadata>> {}
export const fieldPresets = ["email", "password", "url"] as const;
export type FieldPreset = (typeof fieldPresets)[number];

class FieldInfo<
  FieldType extends ConstantFieldKind = any,
  Value extends ConstantFieldTypeInput | null = null,
  ExplicitType = unknown,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
> {
  readonly value: Value;
  readonly type: ConstantFieldTypeInput;
  readonly option: ConstantFieldProps;
  declare fieldType: FieldType;
  declare explicitType: ExplicitType;
  declare mapValue: MapValue;

  constructor(value: Value, option: ConstantFieldProps<FieldType, any, MapValue>) {
    this.value = value;
    const [singleValue, arrDepth] = getNonArrayModel(value as Cls);
    const isEnumValue = isEnum(singleValue);
    const valueType = isEnumValue ? arraiedModel((singleValue as EnumInstance).type, arrDepth) : value;
    this.type = valueType as ConstantFieldTypeInput;
    this.option = {
      ...option,
      ...(isEnumValue ? { enum: singleValue } : {}),
    } as any;
  }
  optional() {
    this.option.nullable = true;
    return this as FieldInfo<FieldType, Value | null, ExplicitType | null, MapValue>;
  }
  meta(meta: ConstantFieldProps["meta"]) {
    this.option.meta = meta;
    return this;
  }
  toField() {
    return ConstantField.fromFieldInfo(this);
  }
}

interface ConstantFieldBuildProps<
  FieldType extends ConstantFieldKind = any,
  FieldValue = any,
  MapValue = any,
  Metadata = any,
  Nullable extends boolean = boolean,
>
  extends FieldOptionCore<FieldValue, MapValue>, FieldOptionDefaults<FieldType, FieldValue, Metadata, Nullable> {
  modelRef: ConstantModelRef;
  arrDepth: number;
  optArrDepth: number;
}

export interface FieldProps extends ConstantFieldBuildProps {
  isClass: boolean;
  isScalar: boolean;
  isArray: boolean;
  isMap: boolean;
}

type ConstantFieldOf<
  FieldType extends ConstantFieldKind,
  Value extends ConstantFieldTypeInput | null,
  ExplicitType,
  MapValue,
  FieldValue = FieldInfoValue<Value, ExplicitType, MapValue>,
> = ConstantField<FieldType, Value, FieldValue, MapValue, FieldFlagsOf<FieldType, Value, IsNullableValue<FieldValue>>>;
type ConstantFieldFromInfo<Info> =
  Info extends FieldInfo<infer FieldType, infer Value, infer ExplicitType, infer MapValue>
    ? ConstantFieldOf<FieldType, Value, ExplicitType, MapValue>
    : never;

export type FieldInfoObjectToFieldObject<Obj extends FieldInfoObject> = {
  [K in keyof Obj]: ConstantFieldFromInfo<Obj[K]>;
};

// eslint-disable-next-line typescript/no-unsafe-declaration-merging -- the constructor's `Object.assign` sets every merged member.
export interface ConstantField<
  FieldType extends ConstantFieldKind = ConstantFieldKind,
  _Value extends ConstantFieldTypeInput | null = any,
  FieldValue = any,
  MapValue = any,
  Flags extends FieldFlags = FieldFlags,
  Metadata = { [key: string]: any },
> extends Readonly<ConstantFieldBuildProps<FieldType, FieldValue, MapValue, Metadata, Flags["nullable"]>> {}
export class ConstantField<
  FieldType extends ConstantFieldKind = ConstantFieldKind,
  _Value extends ConstantFieldTypeInput | null = any,
  FieldValue = any,
  MapValue = any,
  Flags extends FieldFlags = FieldFlags,
  Metadata = { [key: string]: any },
> {
  static getBaseModelField(): FieldObject {
    return {
      id: field(ID).toField(),
      createdAt: field(Date).toField(),
      updatedAt: field(Date).toField(),
      removedAt: field(Date).optional().toField(),
    };
  }
  static getBaseInsightField(): FieldObject {
    return {
      count: field(Int, { default: 0, accumulate: {} }).toField(),
    };
  }
  declare readonly _flags: Flags;
  constructor(props: ConstantFieldBuildProps<FieldType, FieldValue, MapValue, Metadata, Flags["nullable"]>) {
    Object.assign(this, props);
  }

  static fromFieldInfo<Info extends AnyFieldInfo>(fieldInfo: Info): ConstantFieldFromInfo<Info> {
    const [modelRef, arrDepth] = getNonArrayModel(fieldInfo.type as Cls);
    const [option, optArrDepth] = getNonArrayModel(fieldInfo.option);

    const isArray = arrDepth > 0;
    const isMap = modelRef === Map;
    if (isMap && !option.of) throw new ConstantDeclarationError("mapWithoutOf", "Map type must have 'of' option");

    return new ConstantField({
      nullable: option.nullable ?? option.default === "",
      ref: option.ref,
      refPath: option.refPath,
      refType: option.refType,
      default: option.default ?? (isArray ? [] : null),
      type: option.type,
      fieldType: option.fieldType ?? "property",
      immutable: option.immutable ?? false,
      min: option.min,
      max: option.max,
      enum: option.enum,
      select: option.select ?? true,
      minlength: option.minlength,
      maxlength: option.maxlength,
      accumulate: option.accumulate,
      example: option.example,
      of: registeredRef(option.of),
      validate: option.validate,
      text: option.text,
      cascade: option.cascade,
      visual: option.visual ?? false,
      modelRef: registeredRef(modelRef) as ConstantModelRef,
      arrDepth: arrDepth,
      optArrDepth: optArrDepth,
      meta: option.meta ?? {},
    }) as unknown as ConstantFieldFromInfo<Info>;
  }
  get isClass() {
    return !PrimitiveRegistry.has(this.modelRef) && !this.isMap;
  }
  get isScalar() {
    //? An input class is a scalar until its model is registered; it has no id, so a field of one stays embedded.
    return /^(scalar|input)$/.test(this.modelRef.modelType) || PrimitiveRegistry.has(this.modelRef);
  }
  get isArray() {
    return this.arrDepth > 0;
  }
  get isMap() {
    return (this.modelRef as Cls) === Map;
  }
  // Shared by every read path per row, so frozen: a caller that must mutate clones. Lazy because `isScalar` reads
  // `modelRef.modelType`, which `via()` assigns while the model classes are still being wired up.
  #props: FieldProps | null = null;
  getProps(): FieldProps {
    this.#props ??= Object.freeze(this.#buildProps());
    return this.#props;
  }
  #buildProps(): FieldProps {
    return { ...this, isClass: this.isClass, isScalar: this.isScalar, isArray: this.isArray, isMap: this.isMap };
  }
}
export interface FieldObject {
  [key: string]: ConstantField;
}

// A masked field with a `text` role would publish itself through the plaintext search mirror. Distributive because
// `FieldOption` is a union, which a plain `Omit` would collapse to the keys the members share.
type WithoutTextRole<Option> = Option extends unknown ? Omit<Option, "text"> : never;

// `removeWithAny` reads its owner off the row through `refPath`, so the option type refuses one without the other.
type CascadeOption =
  | { cascade?: "removeRef" | "removeWith"; refPath?: string }
  | { cascade: "removeWithAny"; refPath: string };

type WithCascadePair<Option> = Omit<Option, "cascade" | "refPath"> & CascadeOption;

type FieldOption<
  Value extends ConstantFieldTypeInput,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
  Metadata extends { [key: string]: any } = { [key: string]: any },
  _FieldToValue = FieldToValue<Value, MapValue> | null | undefined,
> =
  | WithCascadePair<
      Omit<
        ConstantFieldProps<ConstantFieldKind, _FieldToValue, MapValue, Metadata>,
        "enum" | "meta" | "nullable" | "fieldType" | "select"
      >
    >
  | WithCascadePair<
      Omit<
        ConstantFieldProps<ConstantFieldKind, SingleValue<_FieldToValue>, MapValue, Metadata>,
        "enum" | "meta" | "nullable" | "fieldType" | "select"
      >
    >[];

export type PlainTypeToFieldType<PlainType> = PlainType extends [infer First, ...unknown[]]
  ? PlainTypeToFieldType<First>[]
  : PlainType extends number
    ? typeof Int | typeof Float
    : PlainType extends string
      ? StringConstructor
      : typeof Any;

export const field = <
  ExplicitType,
  Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
>(
  value: Value,
  option: FieldOption<Value, MapValue> = {},
) =>
  new FieldInfo<"property", Value, ExplicitType, MapValue>(value, {
    ...option,
    fieldType: "property",
  });

/** `field(value, { visual: true })`: a stored property the page renders and an agent never sees. */
field.visual = <
  ExplicitType,
  Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
>(
  value: Value,
  option: FieldOption<Value, MapValue> = {},
) =>
  new FieldInfo<"property", Value, ExplicitType, MapValue>(value, {
    ...option,
    fieldType: "property",
    visual: true,
  });
field.hidden = <
  ExplicitType,
  Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
>(
  value: Value,
  option: WithoutTextRole<FieldOption<Value, MapValue>> = {},
) =>
  new FieldInfo<"hidden", Value, ExplicitType, MapValue>(value, {
    ...option,
    fieldType: "hidden",
    nullable: true,
  });
field.secret = <
  ExplicitType,
  Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
>(
  value: Value,
  option: WithoutTextRole<FieldOption<Value, MapValue>> = {},
) =>
  new FieldInfo<"secret", Value | null, ExplicitType | null, MapValue>(value, {
    ...option,
    fieldType: "secret",
    select: false,
    nullable: true,
  });
/** A derived field, never stored. */
export const resolve = <
  ExplicitType,
  Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
  MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never,
>(
  value: Value,
  option: WithoutTextRole<FieldOption<Value, MapValue>> = {},
) =>
  new FieldInfo<"resolve", Value, ExplicitType, MapValue>(value, {
    ...option,
    fieldType: "resolve",
  });
export type FieldBuilder = typeof field;
export type FieldResolver = typeof resolve;
