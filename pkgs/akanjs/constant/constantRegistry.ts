import {
  type Cls,
  type EnumInstance,
  type GetStateObject,
  isEnum,
  PrimitiveRegistry,
  type PrimitiveScalar,
} from "akanjs/base";
import { capitalize, lowerlize } from "akanjs/common";
import { ConstantDeclarationError } from "./constantDeclarationError";
import { type ConstantReference, ConstantReferenceIndex } from "./constantReferenceIndex";
import type { FieldObject } from "./fieldInfo";
import type { PurifiedModel } from "./purify";
import { RefNameClaims, type RefNameOwner } from "./refNameClaims";
import { RefNameClashes } from "./refNameClashes";
import { deserializeValue, serializeValue } from "./serialize";
import type { ConstantType, DefaultOf, DocumentModel, QueryOf } from "./types";
import type { ConstantCls, ConstantModelRef } from "./via";

export class ConstantRegistry {
  static database = new Map<string, ConstantModel>();
  static scalar = new Map<string, ScalarConstantModel>();
  static enum = new Map<string, EnumInstance>();
  static value = new Map<string, unknown>();
  static modelRefNameMap = new Map<Cls, string>();
  //? The app or lib that registered each entry, first registrant first: an app extending a lib model reads `["shared", "shop"]`.
  static origin = new Map<`${ConstantOriginKind}:${string}`, string[]>();
  //? Only a server's start asks about these, so a page's bundle and the page worker's, which have this set, leave them out.
  static readonly #claims = process.env.AKAN_BUNDLE_COMMAND ? null : new RefNameClaims();
  //? A registration piece and the whole `cnst.ts` can both run in one tab; a repeat must not displace an app's extension.
  //? One exports object can register several names, and a name can come again with other classes: neither is a repeat.
  static readonly #built = new WeakMap<object, Map<string, { [modelType: string]: unknown }>>();
  static #remember(constExports: object, refName: string, cnst: object) {
    const byName = ConstantRegistry.#built.get(constExports) ?? new Map<string, { [modelType: string]: unknown }>();
    ConstantRegistry.#built.set(constExports, byName.set(refName, cnst as { [modelType: string]: unknown }));
  }
  static getOrigin(kind: ConstantOriginKind, key: string): string[] {
    return ConstantRegistry.origin.get(`${kind}:${key}`) ?? [];
  }
  static #addOrigin(kind: ConstantOriginKind, key: string, origin?: string) {
    if (!origin) return;
    const chain = ConstantRegistry.getOrigin(kind, key);
    if (chain.at(-1) !== origin) ConstantRegistry.origin.set(`${kind}:${key}`, [...chain, origin]);
  }
  static #claim(
    kind: ConstantOriginKind,
    key: string,
    refs: Cls[],
    { origin, modulePath }: { origin?: string; modulePath: string },
  ) {
    if (!process.env.AKAN_BUNDLE_COMMAND)
      ConstantRegistry.#claims?.claim(kind, key, refs, ConstantRegistry.#ownerOf(origin, modulePath));
  }
  //? Generated `cnst.ts` passes its app or lib; any other registrant is named by the file that called.
  static #ownerOf(origin: string | undefined, modulePath: string): RefNameOwner {
    if (origin) return { key: origin, label: `"${origin}" (${modulePath})` };
    const probe: { stack?: string } = {};
    Error.captureStackTrace?.(probe);
    const frames = (probe.stack ?? "").split("\n").flatMap((line) => {
      const [, file, row] = /([^\s(]+):(\d+):\d+\)?$/.exec(line) ?? [];
      return file && row ? [{ file, row }] : [];
    });
    const caller = frames.find((frame) => frame.file !== frames[0]?.file);
    return caller
      ? { key: caller.file, label: `${caller.file}:${caller.row}` }
      : { key: "", label: "a registrant naming no origin" };
  }
  static assertConsistentRefNames(skippedOrigins: readonly string[] = []) {
    if (!process.env.AKAN_BUNDLE_COMMAND)
      new RefNameClashes((ref) =>
        PrimitiveRegistry.has(ref) || ConstantRegistry.has(ref) ? ConstantRegistry.getModelName(ref) : undefined,
      ).assertConsistent(ConstantRegistry.#claims?.entries.values() ?? [], new Set(skippedOrigins));
  }
  static has(modelRef: Cls): boolean {
    return ConstantRegistry.modelRefNameMap.has(modelRef);
  }
  static getRefName<AllowEmpty extends boolean = false>(
    modelRef: Cls,
    { allowEmpty }: { allowEmpty?: AllowEmpty } = {},
  ): AllowEmpty extends true ? string | undefined : string {
    const refName = ConstantRegistry.modelRefNameMap.get(modelRef);
    if (!refName && !allowEmpty)
      throw new ConstantDeclarationError("notRegistered", `No ref name for modelRef: ${modelRef.name}`);
    return refName as AllowEmpty extends true ? string | undefined : string;
  }
  static getModelName(modelRef: Cls): string {
    if (PrimitiveRegistry.has(modelRef)) return PrimitiveRegistry.getName(modelRef as typeof PrimitiveScalar);
    const refName = ConstantRegistry.getRefName(modelRef);
    const capRefName = capitalize(refName);
    const modelType = (modelRef as ConstantCls).modelType;
    switch (modelType) {
      case "input":
        return `${capRefName}Input`;
      case "object":
        return `${capRefName}Object`;
      case "full":
        return capRefName;
      case "light":
        return `Light${capRefName}`;
      case "insight":
        return `${capRefName}Insight`;
      case "scalar":
        return capRefName;
      default:
        throw new ConstantDeclarationError("invalidModelType", `Invalid model type: ${modelType}`);
    }
  }
  static isFull(modelRef: Cls<unknown, { modelType?: ConstantType }>) {
    return modelRef.modelType === "full";
  }
  static isLight(modelRef: Cls<unknown, { modelType?: ConstantType }>) {
    return modelRef.modelType === "light";
  }
  static isInsight(modelRef: Cls<unknown, { modelType?: ConstantType }>) {
    return modelRef.modelType === "insight";
  }
  static isScalar(modelRef: Cls<unknown, { modelType?: ConstantType }>) {
    return modelRef.modelType === "scalar";
  }
  static #referenceIndex: ConstantReferenceIndex | null = null;
  static setDatabase(refName: string, cnst: ConstantModel) {
    ConstantRegistry.database.set(refName, cnst);
    ConstantRegistry.#referenceIndex = null;
  }
  /** The stored fields of every database model that point at `refName`, directly or through embedded scalars. */
  static referencedBy(refName: string): readonly ConstantReference[] {
    ConstantRegistry.getDatabase(refName);
    ConstantRegistry.#referenceIndex ??= new ConstantReferenceIndex(
      [...ConstantRegistry.database].map(([name, cnst]) => [name, cnst.full] as const),
    );
    return ConstantRegistry.#referenceIndex.of(refName);
  }
  static getDatabase<AllowEmpty extends boolean = false>(
    refName: string,
    { allowEmpty }: { allowEmpty?: AllowEmpty } = {},
  ): AllowEmpty extends true ? ConstantModel | undefined : ConstantModel {
    const info = ConstantRegistry.database.get(refName);
    if (!info && !allowEmpty)
      throw new ConstantDeclarationError("notRegistered", `No database constant model info for ${refName}`);
    return info as AllowEmpty extends true ? ConstantModel | undefined : ConstantModel;
  }
  static setScalar(refName: string, cnst: ScalarConstantModel) {
    ConstantRegistry.scalar.set(refName, cnst);
  }
  static getScalar<AllowEmpty extends boolean = false>(
    refName: string,
    { allowEmpty }: { allowEmpty?: AllowEmpty } = {},
  ): AllowEmpty extends true ? ScalarConstantModel | undefined : ScalarConstantModel {
    const model = ConstantRegistry.scalar.get(refName);
    if (!model && !allowEmpty)
      throw new ConstantDeclarationError("notRegistered", `No scalar constant model for ${refName}`);
    return model as AllowEmpty extends true ? ScalarConstantModel | undefined : ScalarConstantModel;
  }
  static getModelRef(refName: string, modelType?: ConstantType): Cls | typeof PrimitiveScalar {
    if (!modelType) {
      if (PrimitiveRegistry.hasName(refName)) return PrimitiveRegistry.get(refName) as typeof PrimitiveScalar;
      else throw new ConstantDeclarationError("notRegistered", `No model ref found for ${refName}`);
    } else if (modelType === "scalar") return ConstantRegistry.getScalar(refName).model;
    else return ConstantRegistry.getDatabase(refName)[modelType];
  }
  static buildModel<
    T extends string,
    InputRef extends ConstantModelRef,
    ObjectRef extends ConstantModelRef,
    FullFieldObj extends FieldObject,
    FullRef extends ConstantModelRef<any, FullFieldObj>,
    LightRef extends ConstantModelRef,
    InsightRef extends ConstantModelRef,
    Input = InstanceType<InputRef>,
    Obj = InstanceType<ObjectRef>,
    Full = InstanceType<FullRef>,
    Light = InstanceType<LightRef>,
    Insight = InstanceType<InsightRef>,
  >(
    refName: T,
    inputRef: InputRef,
    objectRef: ObjectRef,
    fullRef: FullRef,
    lightRef: LightRef,
    insightRef: InsightRef,
    constExports: Record<string, unknown>,
    origin?: string,
  ) {
    const built = ConstantRegistry.#built.get(constExports)?.get(refName);
    if (
      built?.input === inputRef &&
      built.object === objectRef &&
      built.full === fullRef &&
      built.light === lightRef &&
      built.insight === insightRef
    )
      return built as never;
    const modelRefSet = new Set([inputRef, objectRef, fullRef, lightRef, insightRef]);
    for (const modelRef of modelRefSet) ConstantRegistry.modelRefNameMap.set(modelRef, refName);
    inputRef.modelType = "input";
    objectRef.modelType = "object";
    fullRef.modelType = "full";
    lightRef.modelType = "light";
    insightRef.modelType = "insight";
    //? The `_`-prefixed members are types only; a literal holding them ships their nulls to every page.
    const cnst = {
      refName,
      input: inputRef,
      object: objectRef,
      full: fullRef,
      light: lightRef,
      insight: insightRef,
    } as unknown as ConstantModel<
      T,
      Input,
      Obj,
      Full,
      Light,
      Insight,
      FullFieldObj,
      Capitalize<T>,
      DefaultOf<Full>,
      DefaultOf<Input>,
      GetStateObject<Full>,
      GetStateObject<Input>,
      DefaultOf<Insight>,
      PurifiedModel<Input>,
      DocumentModel<Full>,
      DocumentModel<Input>,
      QueryOf<any>,
      GetStateObject<Light>,
      GetStateObject<Insight>
    >;
    ConstantRegistry.setDatabase(refName, cnst as unknown as ConstantModel);
    ConstantRegistry.#addOrigin("database", refName, origin);
    const owner = { origin, modulePath: `lib/${refName}` };
    ConstantRegistry.#claim("database", refName, [fullRef, lightRef, inputRef, objectRef, insightRef], owner);
    ConstantRegistry.#registerExports(constExports, modelRefSet, owner);
    ConstantRegistry.#remember(constExports, refName, cnst);
    return cnst;
  }
  static buildScalar<T extends string, Model>(
    refName: T,
    Model: Cls<Model>,
    constExports: Record<string, unknown>,
    origin?: string,
  ): ScalarConstantModel<T, Model, DefaultOf<Model>, DocumentModel<Model>, PurifiedModel<Model>> {
    const built = ConstantRegistry.#built.get(constExports)?.get(refName);
    if (built?.model === Model) return built as never;
    ConstantRegistry.modelRefNameMap.set(Model, refName);
    const cnst = { refName, model: Model } as unknown as ScalarConstantModel<
      T,
      Model,
      DefaultOf<Model>,
      DocumentModel<Model>,
      PurifiedModel<Model>
    >;
    ConstantRegistry.#addOrigin("scalar", refName, origin);
    ConstantRegistry.setScalar(refName, cnst as unknown as ScalarConstantModel);
    const owner = { origin, modulePath: `lib/__scalar/${refName}` };
    ConstantRegistry.#claim("scalar", refName, [Model], owner);
    ConstantRegistry.#registerExports(constExports, new Set([Model]), owner);
    ConstantRegistry.#remember(constExports, refName, cnst);
    return cnst;
  }
  static #registerExports(
    constExports: Record<string, unknown>,
    modelRefs: Set<unknown>,
    owner: { origin?: string; modulePath: string },
  ) {
    for (const [key, value] of Object.entries(constExports)) {
      if (modelRefs.has(value)) continue;
      if (typeof value === "function" && isEnum(value as Cls)) {
        const enumKey = lowerlize(key);
        //? A module re-exporting another's enum hands over the same class, which is not a new registrant.
        if (ConstantRegistry.enum.get(enumKey) !== value) ConstantRegistry.#addOrigin("enum", enumKey, owner.origin);
        ConstantRegistry.enum.set(enumKey, value as EnumInstance);
        ConstantRegistry.#claim("enum", (value as EnumInstance).refName, [value as Cls], owner);
      } else ConstantRegistry.value.set(key, value);
    }
  }
  static serialize<Value>(modelRef: Cls | Cls[], value: Value, nullable: boolean = false, of?: Cls | Cls[]): Value {
    return serializeValue(modelRef, value, nullable, of);
  }
  static deserialize<Value>(modelRef: Cls | Cls[], value: Value, nullable: boolean = false, of?: Cls | Cls[]): Value {
    return deserializeValue(modelRef, value, nullable, of);
  }
}

export type ConstantOriginKind = "database" | "scalar" | "enum";

export interface ConstantModel<
  T extends string = string,
  Input = any,
  Obj = any,
  Full = any,
  Light = any,
  Insight = any,
  FullFieldObj extends FieldObject = FieldObject,
  _CapitalizedRefName extends string = Capitalize<T>,
  _Default = DefaultOf<Full>,
  _DefaultInput = DefaultOf<Input>,
  _DefaultState = GetStateObject<Full>,
  _DefaultStateInput = GetStateObject<Input>,
  _DefaultInsight = DefaultOf<Insight>,
  _PurifiedInput = PurifiedModel<Input>,
  _Doc = DocumentModel<Full>,
  _DocInput = DocumentModel<Input>,
  _QueryOfDoc = QueryOf<_Doc>,
  _StateLight = GetStateObject<Light>,
  _StateInsight = GetStateObject<Insight>,
> {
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

export interface ScalarConstantModel<
  T extends string = string,
  Model = any,
  _Default = DefaultOf<Model>,
  _Doc = DocumentModel<Model>,
  _PurifiedInput = PurifiedModel<Model>,
> {
  refName: T;
  model: ConstantCls<Model>;
  _Default: _Default;
  _Doc: _Doc;
  _PurifiedInput: _PurifiedInput;
}
