import { type Cls, type FIELD_META, INTERNAL_META, PrimitiveRegistry } from "akanjs/base";
import {
  type ConstantCls,
  type ConstantField,
  type ConstantFieldTypeInput,
  ConstantRegistry,
  FieldPlan,
} from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import type { DatabaseService, InjectRegistry, LiveRegistry } from "akanjs/service";
import { mapEntriesOf } from "../constant/mapEntries";
import { mapValuesOf } from "../constant/mapValues";
import type { InternalCls } from "./internal";
import type { InternalInfo } from "./internalInfo";
import { ResolveFieldContext } from "./resolveFieldContext";
import type { SignalContext } from "./signalContext";
import { SignalContractError } from "./signalContractError";

type RuntimeRecord = Record<string, unknown>;
/** Request-scoped: the outermost `resolveReturn` starts one and every recursion threads it down. */
type ResolveCache = Map<ConstantFieldTypeInput, Map<string, Promise<unknown>>>;
/** A field whose value may depend on who asks, and in which rows it does. */
interface OwnField {
  key: string;
  isIn: (row: RuntimeRecord) => boolean;
}
interface ResolveMapOption {
  signalContext: SignalContext | null;
  registry: InjectRegistry;
  live: LiveRegistry;
  cache: ResolveCache;
  path: string;
  heldBy: string | null;
}

export class ReturnResolver {
  /** The answers that already said which row they are refused for: a list may hold a hundred such rows. */
  static readonly #warned = new WeakSet<ResolveCache>();
  static async resolveReturn(
    value: unknown,
    {
      signalContext = null,
      returnRef,
      arrDepth,
      registry,
      live,
      cache = new Map(),
      path = "",
      heldBy = null,
      keys,
    }: {
      signalContext?: SignalContext | null;
      returnRef: ConstantFieldTypeInput;
      arrDepth: number;
      registry: InjectRegistry;
      live: LiveRegistry;
      cache?: ResolveCache;
      /** The field path from the endpoint's return to `value`, named by a relation that cannot load. */
      path?: string;
      /** The id of the document that `value` is a part of, told where a relation of it cannot load. */
      heldBy?: string | null;
      /** Those of its fields that are wanted, where not all are. */
      keys?: readonly string[];
    },
  ): Promise<unknown> {
    if (value === null || value === undefined) return value;
    if (PrimitiveRegistry.has(returnRef as Cls)) return value;
    const plan = FieldPlan.of(returnRef as ConstantCls);
    if (!plan.resolvesAsync) return ReturnResolver.#resolveSync(value, plan, arrDepth);
    else if (arrDepth)
      return await Promise.all(
        (value as unknown[]).map((v) =>
          ReturnResolver.resolveReturn(v, {
            signalContext,
            returnRef,
            arrDepth: arrDepth - 1,
            registry,
            live,
            cache,
            path,
            heldBy,
            keys,
          }),
        ),
      );
    const valueRecord = value as RuntimeRecord;
    const resolvedValue = {} as RuntimeRecord;
    const holder = typeof valueRecord.id === "string" ? valueRecord.id : heldBy;
    // Only a field that loads or computes gets a promise: awaiting every field cost a microtask hop per field.
    const pending: Promise<void>[] = [];
    const assign = (key: string, resolved: Promise<unknown>) =>
      pending.push(
        resolved.then((v) => {
          resolvedValue[key] = v;
        }),
      );
    for (const { key, field, kind } of plan.entries) {
      if (kind === "masked" || (keys && !keys.includes(key))) continue;
      if (kind === "value") {
        resolvedValue[key] = valueRecord[key];
        continue;
      }
      const fieldPath = path ? `${path}.${key}` : key;
      if (kind === "computed")
        assign(
          key,
          ReturnResolver.#resolveComputed(key, valueRecord, {
            signalContext,
            returnRef,
            field,
            registry,
            live,
            cache,
            path: fieldPath,
          }),
        );
      else if (kind === "scalar") {
        const scalarPlan = FieldPlan.of(field.modelRef as ConstantCls);
        if (!scalarPlan.resolvesAsync)
          resolvedValue[key] = ReturnResolver.#resolveSync(valueRecord[key], scalarPlan, field.arrDepth);
        else
          assign(
            key,
            ReturnResolver.resolveReturn(valueRecord[key], {
              signalContext,
              returnRef: field.modelRef,
              arrDepth: field.arrDepth,
              registry,
              live,
              cache,
              path: fieldPath,
              heldBy: holder,
            }),
          );
      } else if (kind === "map") {
        const { valueRef } = FieldPlan.mapValueOf(field);
        if (!FieldPlan.of(valueRef).resolvesAsync)
          resolvedValue[key] = ReturnResolver.#resolveMapSync(valueRecord[key], field);
        else
          assign(
            key,
            ReturnResolver.#resolveMap(valueRecord[key], field, {
              signalContext,
              registry,
              live,
              cache,
              path: fieldPath,
              heldBy: holder,
            }),
          );
      } else
        assign(
          key,
          ReturnResolver.#resolveRelation(valueRecord[key], {
            signalContext,
            modelRef: field.modelRef,
            arrDepth: field.arrDepth,
            nullable: field.nullable,
            path: fieldPath,
            heldBy: holder,
            registry,
            live,
            cache,
          }),
        );
    }
    if (pending.length) await Promise.all(pending);
    return resolvedValue;
  }
  /** The fields of `modelRef` that may depend on who asks, one with such a field somewhere inside it among them. */
  static ownFieldsOf(modelRef: ConstantCls, live: LiveRegistry, within: readonly ConstantCls[] = []): OwnField[] {
    const plan = FieldPlan.of(modelRef);
    if (!plan.resolvesAsync || within.includes(modelRef)) return [];
    const holdsOwn = (ref: unknown) =>
      !PrimitiveRegistry.has(ref as Cls) &&
      ReturnResolver.ownFieldsOf(ref as ConstantCls, live, [...within, modelRef]).length > 0;
    return plan.entries.flatMap(({ key, field, kind }): OwnField[] => {
      if (kind === "masked" || kind === "value") return [];
      if (holdsOwn(kind === "map" ? FieldPlan.mapValueOf(field).valueRef : field.modelRef))
        return [{ key, isIn: () => true }];
      if (kind !== "computed") return [];
      const { internalArgs, perReader } = ReturnResolver.#computedBy(modelRef, key, live).info;
      if (!internalArgs.length || !perReader) return [];
      return [{ key, isIn: typeof perReader === "function" ? perReader : () => true }];
    });
  }
  static #computedBy(modelRef: ConstantFieldTypeInput, key: string, live: LiveRegistry) {
    const refName = ConstantRegistry.getRefName(modelRef as ConstantCls);
    const internal = live.internal.get(`${refName}Internal`);
    if (!internal) throw new SignalContractError("notRegistered", `Internal ${refName} is not registered`);
    const internalCls = internal.constructor as InternalCls;
    const info = internalCls[INTERNAL_META][key] as InternalInfo<"resolveField"> | undefined;
    if (!info) throw new SignalContractError("notRegistered", `Internal info ${key} is not found`);
    return { internal, info };
  }
  // The same walk as `resolveReturn` for a class whose plan holds no relation or resolve field, in one pass.
  static #resolveSync(value: unknown, plan: FieldPlan, arrDepth: number): unknown {
    if (value === null || value === undefined) return value;
    if (arrDepth) return (value as unknown[]).map((item) => ReturnResolver.#resolveSync(item, plan, arrDepth - 1));
    const valueRecord = value as RuntimeRecord;
    const resolvedValue = {} as RuntimeRecord;
    for (const { key, field, kind } of plan.entries) {
      if (kind === "value") resolvedValue[key] = valueRecord[key];
      else if (kind === "scalar")
        resolvedValue[key] = ReturnResolver.#resolveSync(
          valueRecord[key],
          FieldPlan.of(field.modelRef as ConstantCls),
          field.arrDepth,
        );
      else if (kind === "map") resolvedValue[key] = ReturnResolver.#resolveMapSync(valueRecord[key], field);
    }
    return resolvedValue;
  }
  static #resolveMapSync(value: unknown, field: ConstantField): unknown {
    const { valueRef, valueDepth } = FieldPlan.mapValueOf(field);
    const plan = FieldPlan.of(valueRef);
    return mapValuesOf(value, (item) =>
      typeof item === "object" ? ReturnResolver.#resolveSync(item, plan, valueDepth) : item,
    );
  }
  static async #resolveMap(value: unknown, field: ConstantField, option: ResolveMapOption): Promise<unknown> {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value))
      return await Promise.all(value.map((item) => ReturnResolver.#resolveMap(item, field, option)));
    const { valueRef: returnRef, valueDepth: arrDepth } = FieldPlan.mapValueOf(field);
    const entries = mapEntriesOf(value).map(async ([key, item]) => {
      if (typeof item !== "object") return [key, item] as const;
      const path = `${option.path}.${key}`;
      return [key, await ReturnResolver.resolveReturn(item, { ...option, returnRef, arrDepth, path })] as const;
    });
    return Object.fromEntries(await Promise.all(entries));
  }
  static async #resolveComputed(
    key: string,
    valueRecord: RuntimeRecord,
    {
      signalContext,
      returnRef,
      field,
      registry,
      live,
      cache,
      path,
    }: {
      signalContext: SignalContext | null;
      returnRef: ConstantFieldTypeInput;
      field: ConstantCls[typeof FIELD_META][string];
      registry: InjectRegistry;
      live: LiveRegistry;
      cache: ResolveCache;
      path: string;
    },
  ): Promise<unknown> {
    const { internal, info: internalInfo } = ReturnResolver.#computedBy(returnRef, key, live);
    const resolveFieldContext = new ResolveFieldContext(valueRecord, { signalContext, internalInfo, internal });
    const resolved = await resolveFieldContext.exec();
    return await ReturnResolver.resolveReturn(resolved, {
      signalContext,
      returnRef: field.modelRef,
      arrDepth: field.arrDepth,
      registry,
      live,
      cache,
      path,
    });
  }
  static async #resolveRelation(
    value: unknown,
    {
      signalContext,
      modelRef,
      arrDepth,
      nullable,
      path,
      heldBy,
      registry,
      live,
      cache,
    }: {
      signalContext: SignalContext | null;
      modelRef: ConstantFieldTypeInput;
      arrDepth: number;
      nullable: boolean;
      path: string;
      heldBy: string | null;
      registry: InjectRegistry;
      live: LiveRegistry;
      cache: ResolveCache;
    },
  ): Promise<unknown> {
    if (arrDepth) {
      if (value === null || value === undefined) return nullable ? null : [];
      const items = await Promise.all(
        (value as unknown[]).map((item) =>
          ReturnResolver.#resolveRelation(item, {
            signalContext,
            modelRef,
            arrDepth: arrDepth - 1,
            nullable: true,
            path,
            heldBy,
            registry,
            live,
            cache,
          }),
        ),
      );
      // A removed or missing document drops out of the list, so a `T[]` never carries a `null` it does not declare.
      return items.filter((item) => item !== null);
    }
    const refName = ConstantRegistry.getRefName(modelRef as ConstantCls);
    const isEmpty = value === null || value === undefined;
    const service = isEmpty ? null : (live.service.get(refName) as DatabaseService | undefined);
    if (!isEmpty && !service) throw new SignalContractError("notRegistered", `Service ${refName} is not registered`);
    // Cached as nullable so one entry serves every reference to the document; the refusal below is each field's own.
    const resolved =
      isEmpty || !service
        ? null
        : await ReturnResolver.#resolveOnce(cache, modelRef, String(value), async () => {
            const loaded = await ReturnResolver.loadNested(value, service, { arrDepth: 0 });
            return await ReturnResolver.resolveReturn(loaded, {
              signalContext,
              returnRef: modelRef,
              arrDepth: 0,
              registry,
              live,
              cache,
              path,
            });
          });
    if (resolved === null && !nullable) {
      if (heldBy && signalContext && !ReturnResolver.#warned.has(cache)) {
        ReturnResolver.#warned.add(cache);
        signalContext.adaptor.logger.warn(
          `${signalContext.key} was refused for one row: ${path} of ${heldBy} is required, and ${isEmpty ? `names no ${refName}` : `the ${refName} ${String(value)} it names is missing or removed`}.`,
        );
      }
      throw new Err.NotFound(
        "base.error.relationNotFound",
        { model: refName, field: path },
        { details: { id: value ?? null, ...(heldBy ? { heldBy } : {}) } },
      );
    }
    return resolved;
  }
  // Once per response per document; the promise is stored so rows asking together coalesce onto the first load.
  static #resolveOnce(
    cache: ResolveCache,
    modelRef: ConstantFieldTypeInput,
    id: string,
    load: () => Promise<unknown>,
  ): Promise<unknown> {
    const byId = cache.get(modelRef) ?? new Map<string, Promise<unknown>>();
    if (!cache.has(modelRef)) cache.set(modelRef, byId);
    const cached = byId.get(id);
    if (cached) return cached;
    const resolving = load();
    byId.set(id, resolving);
    return resolving;
  }
  /** What `value` references: `null` for a document that is gone or soft-removed, which an array leaves out. */
  static async loadNested(
    value: unknown,
    service: DatabaseService,
    { arrDepth }: { arrDepth: number },
  ): Promise<unknown> {
    if (value === null || value === undefined) return null;
    if (arrDepth > 0 && Array.isArray(value) && value.length === 0) return [];
    if (arrDepth === 0) return (await service.__load(String(value)))?.toJSON() ?? null;
    if (arrDepth === 1)
      return (await service.__loadMany(value as string[])).filter((doc) => doc !== null).map((doc) => doc.toJSON());
    const items = await Promise.all(
      (value as unknown[]).map(async (v) => await ReturnResolver.loadNested(v, service, { arrDepth: arrDepth - 1 })),
    );
    return items.filter((item) => item !== null);
  }
}
