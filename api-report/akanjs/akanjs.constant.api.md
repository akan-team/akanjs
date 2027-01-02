# `akanjs/constant`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export declare class BaseInsight {
    count: number;
}

export declare class BaseObject {
    id: string;
    createdAt: Dayjs;
    updatedAt: Dayjs;
    removedAt: Dayjs | null;
}

export type CascadeAction = (typeof cascadeActions)[number];

export declare class CascadePaths {
    readonly removeRef: Map<string, ConstantModelRef>;
    readonly removeWith: Map<string, CascadeWithPath>;
    collect(fieldMap: FieldObject): this;
}

export interface CascadeWithPath {
    readonly key: string;
    readonly modelRef: ConstantModelRef | null;
    readonly refName: null | string;
    readonly typeKey: null | string;
    readonly typeValues: readonly string[];
    readonly anyOwner: boolean;
}

export type ConstantCls<Schema = any, FieldObj extends FieldObject = FieldObject, OwnSchema = Schema, OwnFieldObj extends FieldObject = FieldObj, ModelType extends ConstantType = ConstantType> = (new (obj?: Partial<Schema>) => Schema & ConstantMethods<Schema>) & ConstantStatics<Schema, OwnSchema, OwnFieldObj, ConstantKeyChannels<FieldObj>, ModelType>;

export declare class ConstantDeclarationError extends AkanError<ConstantDeclarationErrorCode> {
}

export type ConstantDeclarationErrorCode = "invalidCascade" | "invalidModelArgs" | "invalidModelType" | "invalidTextField" | "mapWithoutOf" | "notRegistered" | "refNameClash" | "unstorableField";

export interface ConstantField<FieldType extends ConstantFieldKind = ConstantFieldKind, _Value extends ConstantFieldTypeInput | null = any, FieldValue = any, MapValue = any, Flags extends FieldFlags = FieldFlags, Metadata = {
    [key: string]: any;
}> extends Readonly<ConstantFieldBuildProps<FieldType, FieldValue, MapValue, Metadata, Flags["nullable"]>> {
}
export declare class ConstantField<FieldType extends ConstantFieldKind = ConstantFieldKind, _Value extends ConstantFieldTypeInput | null = any, FieldValue = any, MapValue = any, Flags extends FieldFlags = FieldFlags, Metadata = {
    [key: string]: any;
}> {
    static getBaseModelField(): FieldObject;
    static getBaseInsightField(): FieldObject;
    readonly _flags: Flags;
    constructor(props: ConstantFieldBuildProps<FieldType, FieldValue, MapValue, Metadata, Flags["nullable"]>);
    static fromFieldInfo<Info extends AnyFieldInfo>(fieldInfo: Info): ConstantFieldFromInfo<Info>;
    get isClass(): boolean;
    get isScalar(): boolean;
    get isArray(): boolean;
    get isMap(): boolean;
    getProps(): FieldProps;
}

export type ConstantFieldKind = "hidden" | "property" | "resolve" | "secret";

export interface ConstantFieldProps<FieldType extends ConstantFieldKind = ConstantFieldKind, FieldValue = any, MapValue = any, Metadata = {
    [key: string]: any;
}> extends FieldOptionCore<FieldValue, MapValue>, Partial<FieldOptionDefaults<FieldType, FieldValue, Metadata>> {
}

export type ConstantFieldType = ConstantFieldEnumType | ConstantModelRef | MapConstructor | typeof PrimitiveScalar;

export type ConstantFieldTypeInput = ConstantFieldType | ConstantFieldType[] | ConstantFieldType[][] | ConstantFieldType[][][];

export interface ConstantMethods<Schema = any> {
    set(obj: Partial<Schema>): this;
}

export interface ConstantModel<T extends string = string, Input = any, Obj = any, Full = any, Light = any, Insight = any, FullFieldObj extends FieldObject = FieldObject, _CapitalizedRefName extends string = Capitalize<T>, _Default = DefaultOf<Full>, _DefaultInput = DefaultOf<Input>, _DefaultState = GetStateObject<Full>, _DefaultStateInput = GetStateObject<Input>, _DefaultInsight = DefaultOf<Insight>, _PurifiedInput = PurifiedModel<Input>, _Doc = DocumentModel<Full>, _DocInput = DocumentModel<Input>, _QueryOfDoc = QueryOf<_Doc>, _StateLight = GetStateObject<Light>, _StateInsight = GetStateObject<Insight>> {
    refName: T;
    input: ConstantCls<Input>;
    object: ConstantCls<Obj>;
    full: ConstantCls<Full, FullFieldObj>;
    light: ConstantCls<Light>;
    insight: ConstantCls<Insight>;
    _CapitalizedRefName: _CapitalizedRefName;
    _Input: Input;
    _Obj: Obj;
    _Full: Full;
    _Light: Light;
    _Insight: Insight;
    _Default: _Default;
    _DefaultInput: _DefaultInput;
    _DefaultState: _DefaultState;
    _DefaultStateInput: _DefaultStateInput;
    _DefaultInsight: _DefaultInsight;
    _PurifiedInput: _PurifiedInput;
    _Doc: _Doc;
    _DocInput: _DocInput;
    _QueryOfDoc: _QueryOfDoc;
    _StateLight: _StateLight;
    _StateInsight: _StateInsight;
}

export type ConstantModelRef<Schema = any, FieldObj extends FieldObject = FieldObject, ModelType extends ConstantType = ConstantType> = Cls<Schema, {
    [FIELD_META]: FieldObj;
    modelType: ModelType;
    children: Set<ConstantModelRef>;
    relations: Set<ConstantModelRef>;
    enums: Set<EnumInstance>;
    text: TextFieldPaths;
    cascade: CascadePaths;
}>;

export type ConstantOriginKind = "database" | "enum" | "scalar";

export interface ConstantReference {
    readonly model: string;
    readonly field: string;
    readonly arrDepth: number;
    readonly nullable: boolean;
}

export declare class ConstantRegistry {
    static database: Map<string, ConstantModel<string, any, any, any, any, any, FieldObject, Capitalize<string>, DefaultOf<any>, DefaultOf<any>, GetStateObject<any>, GetStateObject<any>, DefaultOf<any>, any, any, any, any, GetStateObject<any>, GetStateObject<any>>>;
    static scalar: Map<string, ScalarConstantModel<string, any, DefaultOf<any>, any, any>>;
    static enum: Map<string, EnumInstance>;
    static value: Map<string, unknown>;
    static modelRefNameMap: Map<new (...args: never[]) => unknown, string>;
    static origin: Map<`database:${string}` | `enum:${string}` | `scalar:${string}`, string[]>;
    static getOrigin(kind: ConstantOriginKind, key: string): string[];
    static assertConsistentRefNames(skippedOrigins?: readonly string[]): void;
    static has(modelRef: Cls): boolean;
    static getRefName<AllowEmpty extends boolean = false>(modelRef: Cls, { allowEmpty }?: {
        allowEmpty?: AllowEmpty;
    }): AllowEmpty extends true ? string | undefined : string;
    static getModelName(modelRef: Cls): string;
    static isFull(modelRef: Cls<unknown, {
        modelType?: ConstantType;
    }>): boolean;
    static isLight(modelRef: Cls<unknown, {
        modelType?: ConstantType;
    }>): boolean;
    static isInsight(modelRef: Cls<unknown, {
        modelType?: ConstantType;
    }>): boolean;
    static isScalar(modelRef: Cls<unknown, {
        modelType?: ConstantType;
    }>): boolean;
    static setDatabase(refName: string, cnst: ConstantModel): void;
    static referencedBy(refName: string): readonly ConstantReference[];
    static getDatabase<AllowEmpty extends boolean = false>(refName: string, { allowEmpty }?: {
        allowEmpty?: AllowEmpty;
    }): AllowEmpty extends true ? ConstantModel | undefined : ConstantModel;
    static setScalar(refName: string, cnst: ScalarConstantModel): void;
    static getScalar<AllowEmpty extends boolean = false>(refName: string, { allowEmpty }?: {
        allowEmpty?: AllowEmpty;
    }): AllowEmpty extends true ? ScalarConstantModel | undefined : ScalarConstantModel;
    static getModelRef(refName: string, modelType?: ConstantType): Cls | typeof PrimitiveScalar;
    static buildModel<T extends string, InputRef extends ConstantModelRef, ObjectRef extends ConstantModelRef, FullFieldObj extends FieldObject, FullRef extends ConstantModelRef<any, FullFieldObj>, LightRef extends ConstantModelRef, InsightRef extends ConstantModelRef, Input = InstanceType<InputRef>, Obj = InstanceType<ObjectRef>, Full = InstanceType<FullRef>, Light = InstanceType<LightRef>, Insight = InstanceType<InsightRef>>(refName: T, inputRef: InputRef, objectRef: ObjectRef, fullRef: FullRef, lightRef: LightRef, insightRef: InsightRef, constExports: Record<string, unknown>, origin?: string): ConstantModel<T, Input, Obj, Full, Light, Insight, FullFieldObj, Capitalize<T>, DefaultOf<Full>, DefaultOf<Input>, GetStateObject<Full>, GetStateObject<Input>, DefaultOf<Insight>, PurifiedModel<Input>, DocumentModel<Full>, DocumentModel<Input>, any, GetStateObject<Light>, GetStateObject<Insight>>;
    static buildScalar<T extends string, Model>(refName: T, Model: Cls<Model>, constExports: Record<string, unknown>, origin?: string): ScalarConstantModel<T, Model, DefaultOf<Model>, DocumentModel<Model>, PurifiedModel<Model>>;
    static serialize<Value>(modelRef: Cls | Cls[], value: Value, nullable?: boolean, of?: Cls | Cls[]): Value;
    static deserialize<Value>(modelRef: Cls | Cls[], value: Value, nullable?: boolean, of?: Cls | Cls[]): Value;
}

export interface ConstantStatics<Schema = any, OwnSchema = Schema, OwnFieldObj extends FieldObject = FieldObject, Keys extends ConstantKeyChannelMap = ConstantKeyChannels<FieldObject>, ModelType extends ConstantType = ConstantType> {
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

export type ConstantType = "full" | "input" | "insight" | "light" | "object" | "scalar";

export declare class ConstantValueError extends AkanError<ConstantValueErrorCode> {
}

export type ConstantValueErrorCode = "invalidValue" | "missingValue" | "unserializableValue";

export interface ConstrainedField {
    modelRef: unknown;
    arrDepth: number;
    min?: number;
    max?: number;
    minlength?: number;
    maxlength?: number;
    type?: FieldPreset;
}

/** @internal */
export type Converter = (value: unknown) => unknown;

/** @internal */
export type CrystalizeFunc<Model> = (self: GetStateObject<Model>, isChild?: boolean) => Model;

/** @internal */
export declare const DEFAULT_PAGE_SIZE = 20;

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

export type DefaultOf<S> = {
    [K in keyof S as S[K] extends (...args: never[]) => unknown ? never : K extends "prototype" ? never : K]: FieldState<S[K]>;
};

export type DefaultOfSchema<Schema, RelationKey = never> = [
    RelationKey
] extends [
    never
] ? Schema : {
    [K in keyof Schema]: (K extends RelationKey ? null : never) | Schema[K];
};

/** @internal */
export interface DefaultPlan {
    shared: Record<string, unknown>;
    perCall: Map<string, (thunkArg?: unknown) => unknown>;
}

export type DocumentConstantModelRef<Schema = any, FieldObj extends FieldObject = FieldObject, ModelType extends ConstantType = ConstantType, DatabaseSchema = Schema> = Cls<Schema, {
    [FIELD_META]: FieldObj;
    modelType: ModelType;
    _DatabaseSchema: DatabaseSchema;
    _ModelType: ModelType;
}>;

export type DocumentModel<T, Unset = undefined> = unknown extends T ? T : T extends (infer S)[] ? DocumentModel<S, Unset>[] : T extends Dayjs | File | Uint8Array | boolean | number | string ? T : T extends Map<infer K, infer V> ? Map<K, DocumentModel<V, Unset>> : Docify<T, Unset>;

export type ExtractFieldInfoObject<Obj extends FieldInfoObject> = {
    [K in keyof Obj]: unknown extends Obj[K]["explicitType"] ? FieldToValue<Obj[K]["value"], Obj[K]["mapValue"]> : Obj[K]["explicitType"];
};

export type FieldBuilder = typeof field;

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

export interface FieldInfoObject {
    [key: string]: AnyFieldInfo;
}

export type FieldInfoObjectToFieldObject<Obj extends FieldInfoObject> = {
    [K in keyof Obj]: ConstantFieldFromInfo<Obj[K]>;
};

/** @internal */
export interface FieldListSchema {
    minItems?: number;
    maxItems?: number;
}

export interface FieldObject {
    [key: string]: ConstantField;
}

export declare class FieldPlan {
    static of(cls: PlanOwner): FieldPlan;
    static find(model: unknown): FieldPlan | null;
    static get generation(): number;
    readonly entries: readonly FieldPlanEntry[];
    constructor(fieldObj: FieldObject);
    entryOf(key: string): FieldPlanEntry | undefined;
    /** @internal */
    static mapValueOf({ of }: {
        of?: unknown;
    }): {
        valueRef: ConstantCls;
        valueDepth: number;
    };
    get resolvesAsync(): boolean;
}

export interface FieldPlanEntry {
    key: string;
    field: ConstantField;
    kind: FieldPlanKind;
    isRelationRef: boolean;
    primitive: null | typeof PrimitiveScalar;
    serializeOption: {
        nullable: boolean;
        key: string;
    };
    isClass: boolean;
    isMap: boolean;
    arrDepth: number;
    of: unknown;
    visual: boolean;
}

export type FieldPlanKind = "computed" | "map" | "masked" | "relation" | "scalar" | "value";

export type FieldPreset = (typeof fieldPresets)[number];

export interface FieldProps extends ConstantFieldBuildProps {
    isClass: boolean;
    isScalar: boolean;
    isArray: boolean;
    isMap: boolean;
}

/** @internal */
export interface FieldQueryMeta {
    refName: string;
    queryKey: null | string;
    queryArgs?: (() => unknown[]) | unknown[];
}

export type FieldResolver = typeof resolve;

export type FieldState<T> = T extends {
    id: string;
} ? T | null : T;

export type FieldToValue<Field, MapValue = any> = Field extends null ? null : Field extends MapConstructor ? Map<string, FieldToValue<MapValue>> : Field extends (infer F)[] ? FieldToValue<F>[] : Field extends BooleanConstructor | DateConstructor | StringConstructor | typeof PrimitiveScalar ? Field[typeof SERVER_VALUE] : Field extends ConstantModelRef ? UnCls<Field> : Field extends {
    [SERVER_VALUE]: infer V;
} ? V : Field extends Cls ? UnCls<Field> : never;

/** @internal */
export interface FieldValueSchema {
    minimum?: number;
    maximum?: number;
    minLength?: number;
    maxLength?: number;
    format?: string;
}

/** @internal */
export type GetPlainObject<T, O extends string> = Omit<{
    [K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K extends "refresh" | "save" | "set" ? never : K]: T[K];
}, O>;

/** @internal */
export declare class HydrationPlan {
    static of(cls: PlanOwner): HydrationPlan;
    constructor(fieldObj: FieldObject);
    construct(instance: object, source?: Record<string, unknown> | null): void;
    assign(instance: object, source: Record<string, unknown>): void;
}

/** @internal */
export declare class InputParser {
    static parse(argRef: Cls, arrDepth: number, value: unknown, option: ParseOption): unknown;
    static isRequired(field: ConstantField): boolean;
}

export declare class InvalidInputError extends AkanError<"invalidInput" | "missingInput"> {
    readonly path: string;
    readonly reason: "invalid" | "missing";
    readonly expected: null | string;
    constructor(path: string, expected: null | string);
}

export declare const MAX_PAGE_SIZE = 500;

export interface MaskModel {
    name: string;
}

/** @internal */
export interface MissingFieldRule {
    masksSecrets: boolean;
    copiesThunkArrays: boolean;
    declaredOnly: boolean;
    nullsUndefinedPrimitive: boolean;
}

/** @internal */
export type MissingFieldUse = keyof typeof missingFieldRules;

export type NonFunctionalKeys<T> = {
    [K in keyof T]: T[K] extends (...args: never[]) => unknown ? never : K;
}[keyof T];

export type ParamFieldType = (typeof PrimitiveScalar & {
    [CLIENT_VALUE]: Dayjs | boolean | number | string;
}) | EnumInstance<string, any>;

export type PlainTypeToFieldType<PlainType> = PlainType extends [
    infer First,
    ...unknown[]
] ? PlainTypeToFieldType<First>[] : PlainType extends number ? typeof Float | typeof Int : PlainType extends string ? StringConstructor : typeof Any;

export interface ProtoAppInfo {
    appId: null | string;
    appName: string;
    deviceId: null | string;
    platform: "android" | "ios" | null;
    major: number;
    minor: number;
    patch: number;
    branch: string;
    buildNum: null | string;
    versionOs: null | string;
    isEmulator: boolean | null;
}

export interface ProtoFile extends ProtoLightFile {
    progress: null | number;
    mimetype: string;
    encoding: string;
    origin: null | string;
    lastModifiedAt: Dayjs;
}

export interface ProtoLightFile {
    id: string;
    filename: string;
    abstractData: null | string;
    imageSize: [
        number,
        number
    ];
    progress?: null | number;
    url: string;
    size: number;
    status: string;
    createdAt: Dayjs;
    updatedAt: Dayjs;
    removedAt: Dayjs | null;
}

export interface ProtoPatch {
    source: ProtoFile;
    build: ProtoFile;
    appBuild: ProtoFile | null;
    status: "active" | "expired";
    at: Dayjs;
}

export type PurifiedModel<T> = unknown extends T ? T : T extends (infer S)[] ? PurifiedModel<S>[] : T extends Dayjs | File | boolean | number | string ? T : T extends Map<infer K, infer V> ? Map<K, PurifiedModel<V>> : PurifiedWithObjectToId<T>;

export type PurifyFunc<Input, _DefaultInput = DefaultOf<Input>, _PurifiedInput = PurifiedModel<Input>> = (self: _DefaultInput, isChild?: boolean) => _PurifiedInput | null;

export type QueryOf<_T = any> = any;

/** @internal */
export declare class RequestValue {
    static admit(value: unknown, path: string): void;
    static isFrom(value: unknown): boolean;
}

export interface ScalarConstantModel<T extends string = string, Model = any, _Default = DefaultOf<Model>, _Doc = DocumentModel<Model>, _PurifiedInput = PurifiedModel<Model>> {
    refName: T;
    model: ConstantCls<Model>;
    _Default: _Default;
    _Doc: _Doc;
    _PurifiedInput: _PurifiedInput;
}

export type Serialized<O> = O extends (infer V)[] ? Serialized<V>[] : O extends Dayjs ? Date : O extends Map<infer K, infer V> ? {
    [key in K & string]: Serialized<V>;
} : O extends object ? {
    [K in keyof O]: Serialized<O[K]>;
} : O;

export type ServerArgModel<T> = unknown extends T ? T : T extends Uint8Array ? Uint8Array<ArrayBuffer> : T extends (infer S)[] ? ServerArgModel<S>[] : DocumentModel<T>;

export type ServerReturnModel<T> = DocumentModel<T, null>;

export declare class TextFieldPathSet {
    readonly title: Set<string>;
    readonly desc: Set<string>;
    readonly tag: Set<string>;
    readonly thumb: Set<string>;
    readonly filter: Set<string>;
}

export declare class TextFieldPaths extends TextFieldPathSet {
    readonly children: TextFieldPathSet;
    collect(fieldMap: FieldObject): this;
}

export type TextFieldRole = (typeof textFieldRoles)[number];

export type UploadableClientArg<T> = [
    T
] extends [
    File[]
] ? FileList | File[] : T;

/** @internal */
export declare const agentRead: (modelRef: unknown, value: unknown, arrDepth?: number) => unknown;

export declare const cascadeActions: readonly [
    "removeRef",
    "removeWith",
    "removeWithAny"
];

/** @internal */
export declare const converterOf: (props: FieldProps) => Converter;

export declare const crystalize: (field: FieldProps, value: unknown) => unknown;

/** @internal */
export declare const dateAccessorOf: (key: string) => PropertyDescriptor;

/** @internal */
export declare const dateSlotOf: (key: string) => symbol;

/** @internal */
export declare const defaultPlanOf: (fieldObj: FieldObject, use?: MissingFieldUse) => DefaultPlan;

export declare const deserialize: (argRef: ConstantModelRef | PrimitiveScalar, arrDepth: number, value: unknown, { key, nullable, convertFn, enum: enumRef, isKept }: DeserializeOption) => null | object[];

/** @internal */
export declare const deserializeKept: <Value>(modelRef: Cls | Cls[], value: Value, nullable?: boolean) => Value;

/** @internal */
export declare const deserializeValue: <Value>(modelRef: Cls | Cls[], value: Value, nullable?: boolean, of?: Cls | Cls[], isKept?: boolean) => Value;

export declare const field: {
    <ExplicitType, Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never>(value: Value, option?: FieldOption<Value, MapValue>): FieldInfo<"property", Value, ExplicitType, MapValue>;
    visual<ExplicitType, Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never>(value: Value, option?: FieldOption<Value, MapValue>): FieldInfo<"property", Value, ExplicitType, MapValue>;
    hidden<ExplicitType, Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never>(value: Value, option?: WithoutTextRole<FieldOption<Value, MapValue>>): FieldInfo<"hidden", Value, ExplicitType, MapValue>;
    secret<ExplicitType, Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never>(value: Value, option?: WithoutTextRole<FieldOption<Value, MapValue>>): FieldInfo<"secret", Value | null, ExplicitType | null, MapValue>;
};

/** @internal */
export declare const fieldListExpectation: (field: ConstrainedField, list: readonly unknown[]) => null | string;

/** @internal */
export declare const fieldListSchema: (field: ConstrainedField) => FieldListSchema;

export declare const fieldPresets: readonly [
    "email",
    "password",
    "url"
];

/** @internal */
export declare const fieldQueryMetaOf: (refName: string, field: string) => FieldQueryMeta | undefined;

export declare const fieldValueExpectation: (field: ConstrainedField, value: unknown) => null | string;

/** @internal */
export declare const fieldValueSchema: (field: ConstrainedField) => FieldValueSchema;

/** @internal */
export declare const freshPrimitiveValue: <T>(value: T) => T;

export declare const getDefault: <T>(fieldObj: FieldObject) => DefaultOf<T>;

/** @internal */
export declare const hasMissingFieldValue: (plan: DefaultPlan, key: string) => boolean;

export declare const immerify: <T extends object>(modelRef: ConstantModelRef, objOrArr: T) => T;

/** @internal */
export declare const isDateSlotField: (props: {
    modelRef: unknown;
    isArray: boolean;
    isMap: boolean;
}) => boolean;

export declare const labelOf: (model: unknown, value: unknown) => string | undefined;

/** @internal */
export declare const leakingFieldsOf: (model: MaskModel, value: Record<string, unknown>) => string[];

export declare const makePurify: <I>(modelRef: ConstantModelRef<I>) => PurifyFunc<I>;

export declare const mask: (model: MaskModel, value: unknown) => unknown;

/** @internal */
export declare const maskFieldsOf: (model: MaskModel) => FieldObject | null;

/** @internal */
export declare const missingFieldRules: {
    readonly form: {
        readonly masksSecrets: true;
        readonly copiesThunkArrays: false;
        readonly declaredOnly: false;
        readonly nullsUndefinedPrimitive: false;
    };
    readonly read: {
        readonly masksSecrets: false;
        readonly copiesThunkArrays: true;
        readonly declaredOnly: false;
        readonly nullsUndefinedPrimitive: true;
    };
    readonly write: {
        readonly masksSecrets: false;
        readonly copiesThunkArrays: true;
        readonly declaredOnly: true;
        readonly nullsUndefinedPrimitive: true;
    };
};

/** @internal */
export declare const missingFieldValue: (plan: DefaultPlan, key: string, thunkArg?: unknown) => unknown;

/** @internal */
export declare const refusedIn: (error: unknown, field: string) => unknown;

export declare const resolve: <ExplicitType, Value extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never>(value: Value, option?: WithoutTextRole<FieldOption<Value, MapValue>>) => FieldInfo<"resolve", Value, ExplicitType, MapValue>;

/** @internal */
export declare const resolvePageLimit: (limit: unknown, fallback?: number) => number;

/** @internal */
export declare const resolvePageSkip: (skip: unknown) => number;

export declare const serialize: (argRef: ConstantModelRef | PrimitiveScalar, arrDepth: number, value: unknown, serializeType: "input" | "object" | undefined, { nullable, key }: {
    nullable?: boolean;
    key?: string;
}) => null | object[];

/** @internal */
export declare const serializeCarried: (inputRef: ConstantCls, value: Record<string, unknown>) => {
    [k: string]: unknown;
};

/** @internal */
export declare const serializeValue: <Value>(modelRef: Cls | Cls[], value: Value, nullable?: boolean, of?: Cls | Cls[]) => Value;

/** @internal */
export declare const stripSecrets: (model: MaskModel, value: unknown) => unknown;

export declare const textFieldRoles: readonly [
    "title",
    "desc",
    "tag",
    "thumb",
    "filter"
];

/** @internal */
export declare const toDateValue: (value: unknown) => Date | null | undefined;

/** @internal */
export declare const unfitFieldsOf: (modelRef: ConstantModelRef, self: object) => string[];

export declare const unsetDate: Dayjs;

export declare function via<Obj extends BaseObject, ObjFieldObj extends FieldObject, K extends NonFunctionalKeys<OmitBase<Obj>>, ResolveField extends (resolve: FieldResolver) => FieldInfoObject, LightModels extends Cls[], _DirectSchema extends object = ObjectAssign<[
    Pick<Obj, K> & BaseObject,
    ResolvedSchema<ResolveField>
]>, _Schema extends object = MergeWithOwnSchemas<LightModels, _DirectSchema>, _DirectFieldObj extends FieldObject = ObjectAssign<[
    Pick<ObjFieldObj, K & keyof ObjFieldObj>,
    ResolvedFieldObject<ResolveField>
]>, _FieldObj extends FieldObject = MergeWithOwnFieldObjects<LightModels, _DirectFieldObj> & FieldObject>(modelRef: Cls<Obj, {
    [FIELD_META]: ObjFieldObj;
}>, fields: readonly K[], resolveField: ResolveField, ...lightModelRefs: LightModels): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "light">;
export declare function via<BuildField extends (builder: FieldBuilder) => FieldInfoObject, _DirectSchema extends object = BuiltSchema<BuildField>, _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>>(buildField: BuildField): ConstantCls<_DirectSchema, _DirectFieldObj, _DirectSchema, _DirectFieldObj, "input" | "scalar">;
export declare function via<BuildField extends (builder: FieldBuilder) => FieldInfoObject, FirstInput extends Cls, Inputs extends Cls[], _DirectSchema extends object = BuiltSchema<BuildField>, _InputRefs extends Cls[] = [
    FirstInput,
    ...Inputs
], _Schema extends object = MergeWithOwnSchemas<_InputRefs, _DirectSchema>, _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>, _FieldObj extends FieldObject = MergeWithOwnFieldObjects<_InputRefs, _DirectFieldObj> & FieldObject>(buildField: BuildField, firstExtendInputRef: FirstInput, ...extendInputRefs: Inputs): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "input">;
export declare function via<Full extends BaseObject, BuildField extends (builder: FieldBuilder) => FieldInfoObject, Insights extends Cls[], _DirectSchema extends object = ObjectAssign<[
    BaseInsight,
    BuiltSchema<BuildField>
]>, _Schema extends object = MergeWithOwnSchemas<Insights, _DirectSchema>, _DirectFieldObj extends FieldObject = BuiltFieldObject<BuildField>, _FieldObj extends FieldObject = MergeWithOwnFieldObjects<Insights, _DirectFieldObj> & FieldObject>(modelRef: Cls<Full>, buildField: BuildField, ...extendInsightRefs: Insights): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "insight">;
export declare function via<Input, InputFieldObj extends FieldObject, BuildField extends (builder: FieldBuilder) => FieldInfoObject, ObjectModels extends Cls[], _DirectSchema extends object = ObjectAssign<[
    Input & object,
    BaseObject,
    BuiltSchema<BuildField>
]>, _Schema extends object = MergeWithOwnSchemas<ObjectModels, _DirectSchema>, _DirectFieldObj extends FieldObject = ObjectAssign<[
    InputFieldObj,
    BuiltFieldObject<BuildField>
]>, _FieldObj extends FieldObject = MergeWithOwnFieldObjects<ObjectModels, _DirectFieldObj> & FieldObject>(inputRef: Cls<Input, {
    [FIELD_META]: InputFieldObj;
}>, buildField: BuildField, ...extendObjectRefs: ObjectModels): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "object">;
export declare function via<Obj, ObjFieldObj extends FieldObject, Light, LightFieldObj extends FieldObject, ResolveField extends (resolve: FieldResolver) => FieldInfoObject, FullModels extends Cls[], _DirectSchema extends object = ObjectAssign<[
    Obj & object,
    Light & object,
    ResolvedSchema<ResolveField>
]>, _Schema extends object = MergeWithOwnSchemas<FullModels, _DirectSchema>, _DirectFieldObj extends FieldObject = ObjectAssign<[
    ObjFieldObj,
    LightFieldObj,
    ResolvedFieldObject<ResolveField>
]>, _FieldObj extends FieldObject = MergeWithOwnFieldObjects<FullModels, _DirectFieldObj> & FieldObject>(objectRef: Cls<Obj, {
    [FIELD_META]: ObjFieldObj;
}>, lightModelRef: Cls<Light, {
    [FIELD_META]: LightFieldObj;
}>, resolveField: ResolveField, ...fullModelRefs: FullModels): ConstantCls<_Schema, _FieldObj, _Schema, _FieldObj, "full">;

/** @internal */
export declare const withSharedInstances: <T>(hydrate: () => T) => T;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type AnyFieldInfo = FieldInfo<any, ConstantFieldTypeInput | null, any, any>;

type BaseFields = "createdAt" | "id" | "removedAt" | "updatedAt";

type BuiltFieldObject<BuildField extends (builder: FieldBuilder) => FieldInfoObject> = FieldInfoObjectToFieldObject<ReturnType<BuildField>>;

type BuiltSchema<BuildField extends (builder: FieldBuilder) => FieldInfoObject> = ExtractFieldInfoObject<ReturnType<BuildField>>;

type CascadeOption = {
    cascade: "removeWithAny";
    refPath: string;
} | {
    cascade?: "removeRef" | "removeWith";
    refPath?: string;
};

interface ConstantFieldBuildProps<FieldType extends ConstantFieldKind = any, FieldValue = any, MapValue = any, Metadata = any, Nullable extends boolean = boolean> extends FieldOptionCore<FieldValue, MapValue>, FieldOptionDefaults<FieldType, FieldValue, Metadata, Nullable> {
    modelRef: ConstantModelRef;
    arrDepth: number;
    optArrDepth: number;
}

type ConstantFieldEnumType = EnumInstance<string, any>;

type ConstantFieldFromInfo<Info> = Info extends FieldInfo<infer FieldType, infer Value, infer ExplicitType, infer MapValue> ? ConstantFieldOf<FieldType, Value, ExplicitType, MapValue> : never;

type ConstantFieldOf<FieldType extends ConstantFieldKind, Value extends ConstantFieldTypeInput | null, ExplicitType, MapValue, FieldValue = FieldInfoValue<Value, ExplicitType, MapValue>> = ConstantField<FieldType, Value, FieldValue, MapValue, FieldFlagsOf<FieldType, Value, IsNullableValue<FieldValue>>>;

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

type ConstantKeyChannels<FieldObj extends FieldObject> = string extends keyof FieldObj ? {
    [Channel in keyof ConstantKeyChannelMap]: never;
} : {
    optional: KeysByFlag<FieldObj, "nullable">;
    relation: KeysByFlag<FieldObj, "relation">;
    primitive: KeysByFlag<FieldObj, "primitive">;
    scalar: KeysByFlag<FieldObj, "scalar">;
    enum: KeysByFlag<FieldObj, "enum">;
    map: KeysByFlag<FieldObj, "map">;
    hidden: KeysByFlag<FieldObj, "hidden">;
    secret: KeysByFlag<FieldObj, "secret">;
};

interface DeserializeOption {
    key?: string;
    nullable?: boolean;
    convertFn?: (value: unknown) => unknown;
    enum?: EnumInstance;
    /** @internal */
    isKept?: boolean;
}

type Docify<T, Unset, _StateKeys extends keyof GetStateObject<T> = keyof GetStateObject<T>> = unknown extends T ? T : {
    [K in _StateKeys as null extends T[K] ? never : K]-?: ObjectToId<NonNullable<T[K]>, Unset>;
} & {
    [K in _StateKeys as null extends T[K] ? K : never]?: ObjectToId<NonNullable<T[K]>, Unset> | Unset | undefined;
};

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

declare class FieldInfo<FieldType extends ConstantFieldKind = any, Value extends ConstantFieldTypeInput | null = null, ExplicitType = unknown, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never> {
    readonly value: Value;
    readonly type: ConstantFieldTypeInput;
    readonly option: ConstantFieldProps;
    fieldType: FieldType;
    explicitType: ExplicitType;
    mapValue: MapValue;
    constructor(value: Value, option: ConstantFieldProps<FieldType, any, MapValue>);
    optional(): FieldInfo<FieldType, Value | null, ExplicitType | null, MapValue>;
    meta(meta: ConstantFieldProps["meta"]): this;
    toField(): ConstantFieldFromInfo<this>;
}

type FieldInfoValue<Value, ExplicitType, MapValue> = unknown extends ExplicitType ? FieldToValue<Value, MapValue> : ExplicitType;

type FieldKindSource<Value> = NonNullable<SingleValue<Value>>;

type FieldOption<Value extends ConstantFieldTypeInput, MapValue = Value extends MapConstructor ? typeof PrimitiveScalar : never, Metadata extends {
    [key: string]: any;
} = {
    [key: string]: any;
}, _FieldToValue = FieldToValue<Value, MapValue> | null | undefined> = WithCascadePair<Omit<ConstantFieldProps<ConstantFieldKind, SingleValue<_FieldToValue>, MapValue, Metadata>, "enum" | "fieldType" | "meta" | "nullable" | "select">>[] | WithCascadePair<Omit<ConstantFieldProps<ConstantFieldKind, _FieldToValue, MapValue, Metadata>, "enum" | "fieldType" | "meta" | "nullable" | "select">>;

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
    of?: MapValue;
    validate?: (value: FieldValue, model: any) => boolean;
    text?: TextFieldRole;
    cascade?: CascadeAction;
}

interface FieldOptionDefaults<FieldType, FieldValue, Metadata, Nullable extends boolean = boolean> {
    nullable: Nullable;
    default: ((doc: {
        id: string;
    }) => FieldValue) | FieldValue;
    fieldType: FieldType;
    immutable: boolean;
    select: boolean;
    visual: boolean;
    meta: Metadata;
}

type IsEnumSource<Source> = Source extends EnumInstance<string, any> ? true : false;

type IsKind<FieldType, Kind extends ConstantFieldKind> = FieldType extends Kind ? true : false;

type IsMapSource<Source> = Source extends MapConstructor ? true : false;

type IsNullableValue<Value> = null extends Value ? true : false;

type IsPrimitiveSource<Source> = Source extends typeof PrimitiveScalar ? true : false;

type IsRelationSource<Source> = UnCls<Source> extends BaseObject ? true : false;

type IsScalarKind<Relation, Enum, Primitive, IsMap> = Relation extends true ? false : Enum extends true ? false : Primitive extends true ? false : IsMap extends true ? false : true;

type KeysByFlag<FieldObj extends FieldObject, Flag extends keyof FieldFlags> = {
    [K in keyof FieldObj]: FieldObj[K] extends {
        readonly _flags: {
            readonly [F in Flag]: true;
        };
    } ? K : never;
}[keyof FieldObj];

type MergeOwnFieldObjects<Models extends object[]> = ObjectAssignKeyOfObjects<Models, "_OwnFieldObj">;

type MergeOwnSchemas<Models extends object[]> = ObjectAssignKeyOfObjects<Models, "_OwnSchema">;

type MergeWithOwnFieldObjects<Models extends object[], OwnFieldObj extends object> = ObjectAssign<[
    MergeOwnFieldObjects<Models>,
    OwnFieldObj
]>;

type MergeWithOwnSchemas<Models extends object[], OwnSchema extends object> = ObjectAssign<[
    MergeOwnSchemas<Models>,
    OwnSchema
]>;

type ObjectToId<O, Unset> = O extends BaseObject ? string : O extends BaseObject[] ? string[] : O extends Dayjs ? Dayjs : O extends object ? DocumentModel<O, Unset> : O;

type OmitBase<T> = Omit<T, BaseFields>;

interface ParseOption {
    key: string;
    nullable?: boolean;
    enum?: EnumInstance;
}

// constant/fieldPlan
interface PlanOwner {
    [FIELD_META]: FieldObject;
}

// constant/hydrationPlan
interface PlanOwner {
    [FIELD_META]: FieldObject;
}

type Purified<O> = O extends BaseObject ? string : O extends BaseObject[] ? string[] : O extends Dayjs ? Dayjs : O extends object ? PurifiedModel<O> : O;

type PurifiedWithObjectToId<T, StateKeys extends keyof GetStateObject<T> = keyof GetStateObject<T>> = unknown extends T ? T : {
    [K in StateKeys as null extends T[K] ? never : K]: Purified<T[K]>;
} & {
    [K in StateKeys as null extends T[K] ? K : never]?: Purified<T[K]> | undefined;
};

type ResolvedFieldObject<ResolveField extends (resolve: FieldResolver) => FieldInfoObject> = FieldInfoObjectToFieldObject<ReturnType<ResolveField>>;

type ResolvedSchema<ResolveField extends (resolve: FieldResolver) => FieldInfoObject> = ExtractFieldInfoObject<ReturnType<ResolveField>>;

type WithCascadePair<Option> = Omit<Option, "cascade" | "refPath"> & CascadeOption;

type WithoutTextRole<Option> = Option extends unknown ? Omit<Option, "text"> : never;
```
