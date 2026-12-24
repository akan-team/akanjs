import { type BaseEnv, type Cls, INJECT_META, LIBS_REMOVE_HOOK, type PromiseOrObject } from "akanjs/base";
import { applyMixins, Logger, lowerlize, modelNames, moduleNames } from "akanjs/common";
import type { DatabaseModel } from "akanjs/document";
import { ComposedFields } from "./composedFields";
import { InjectError } from "./injectError";
import {
  type ExtractInjectInfoObject,
  type InjectBuilder,
  InjectInfo,
  injectionBuilder,
  type InjectType,
} from "./injectInfo";
import type { DatabaseAdaptor } from "./predefinedAdaptor";
import { AfterCommitHooks } from "./predefinedAdaptor/sql/AfterCommitHooks";
import type { DatabaseService, DatabaseServiceForModel } from "./types";

interface ServiceOptions {
  enabled?: boolean | (() => boolean);
  /** The `SERVER_MODE` process that mounts the module, endpoints included; `all` mounts every mode and an unset mode mounts everywhere. */
  serverMode?: "batch" | "federation";
  /** The operation modes the module mounts in; `modules: ["@edge"]` selects every module that lists `edge`. */
  operationMode?: BaseEnv["operationMode"][];
}
export type ServiceType = "database" | "plain";

type DatabaseServiceData = Record<string, unknown>;
type DatabaseServiceDoc = Record<string, unknown>;
type DatabaseServicePatch = Partial<DatabaseServiceDoc>;

const avoidKeys = new Set([
  "onInit",
  "onServe",
  "onDestroy",
  "transaction",
  "afterCommit",
  "_libsOnInit",
  "_libsOnServe",
  "_libsOnDestroy",
  "_preCreate",
  "_postCreate",
  "_preUpdate",
  "_postUpdate",
  "_preRemove",
  "_postRemove",
  "_libsPreCreate",
  "_libsPostCreate",
  "_libsPreUpdate",
  "_libsPostUpdate",
  "_libsPreRemove",
  "_libsPostRemove",
]);

const databaseOf = (service: { __database?: DatabaseAdaptor }, method: string) => {
  if (!service.__database)
    throw new InjectError(
      "notInitialized",
      `${service.constructor.name}.${method}() has no database: only a service the server booted has one`,
    );
  return service.__database;
};

export interface Service {
  readonly logger: Logger;
  /** In every process that starts the app, an `ops` command, a console and a script included: wiring and caches. */
  onInit(): Promise<void> | void;
  _libsOnInit(): Promise<void>;
  /**
   * In a process that serves alone, after every `onInit` and before its port opens or its schedules run: taking over
   * what a stopped server left open belongs here. Each replica and each batch process runs it.
   */
  onServe(): Promise<void> | void;
  _libsOnServe(): Promise<void>;
  onDestroy(): Promise<void> | void;
  _libsOnDestroy(): Promise<void>;
  transaction<T>(fn: () => PromiseOrObject<T>): Promise<T>;
  afterCommit(fn: () => unknown): Promise<void>;
}

export type ServiceCls<
  RefName extends string = string,
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` keeps generated service types from gaining object prototype keys.
  Methods = {},
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` keeps services with no injections assignable.
  InjectMap extends { [key: string]: InjectInfo } = {},
> = Cls<
  Methods & ExtractInjectInfoObject<InjectMap> & Service,
  {
    readonly refName: RefName;
    readonly type: ServiceType;
    readonly [INJECT_META]: InjectMap;
    readonly enabled: boolean;
    readonly operationMode: readonly string[] | undefined;
  }
>;

export function serve<RefName extends string, Injection extends InjectBuilder>(
  refName: RefName,
  injectBuilder: Injection,
  ...extendSrvs: Cls[]
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` preserves plain service method inference.
): ServiceCls<RefName, {}, ReturnType<Injection>>;
export function serve<RefName extends string, Injection extends InjectBuilder>(
  refName: RefName,
  option: ServiceOptions,
  injectBuilder: Injection,
  ...extendSrvs: Cls[]
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` preserves plain service method inference.
): ServiceCls<RefName, {}, ReturnType<Injection>>;
export function serve<Db extends DatabaseModel, Injection extends InjectBuilder, LibSrvs extends Cls[] = []>(
  db: Db,
  injectBuilder: Injection,
  ...extendSrvs: LibSrvs
): ServiceCls<Db["refName"], DatabaseServiceForModel<Db, LibSrvs>, ReturnType<Injection>>;
export function serve<Db extends DatabaseModel, Injection extends InjectBuilder, LibSrvs extends Cls[] = []>(
  db: Db,
  option: ServiceOptions,
  injectBuilder: Injection,
  ...extendSrvs: LibSrvs
): ServiceCls<Db["refName"], DatabaseServiceForModel<Db, LibSrvs>, ReturnType<Injection>>;

export function serve(
  refNameOrDb: string | DatabaseModel,
  optionOrInjectBuilder: ServiceOptions | InjectBuilder,
  injectBuilderOrExtendSrv?: InjectBuilder<Exclude<InjectType, "database">> | Cls,
  ...extendSrvs: Cls[]
) {
  const refName = typeof refNameOrDb === "string" ? lowerlize(refNameOrDb) : refNameOrDb.refName;
  const option: ServiceOptions = typeof optionOrInjectBuilder === "object" ? optionOrInjectBuilder : { enabled: true };
  const injectBuilder =
    typeof optionOrInjectBuilder === "function" ? optionOrInjectBuilder : (injectBuilderOrExtendSrv as InjectBuilder);
  const extSrvs = [
    ...(typeof optionOrInjectBuilder === "function" && injectBuilderOrExtendSrv ? [injectBuilderOrExtendSrv] : []),
    ...extendSrvs,
  ] as ServiceCls[];
  const { enabled: enabledOption, serverMode } = option;
  let enabledCache: boolean | undefined;
  const serviceType = typeof refNameOrDb === "string" ? "plain" : "database";
  const injectInfoMap = injectBuilder(injectionBuilder(refName));
  if (serviceType === "database")
    Object.assign(injectInfoMap, {
      [modelNames(refName).modelModel]: new InjectInfo("database", { parentRefName: refName }),
      __databaseModel: new InjectInfo("database", { parentRefName: refName }),
    });
  const srvRef = class Service {
    static readonly type = serviceType;
    static readonly refName = refName;
    static readonly operationMode: readonly string[] | undefined = option.operationMode;
    static get enabled() {
      if (enabledOption === undefined) {
        // Never cached: one process may boot several servers, each under its own SERVER_MODE (`TestServer` sets it).
        const mode = process.env.SERVER_MODE ?? "all";
        return !serverMode || mode === serverMode || mode === "all";
      }
      // A thunk resolves on first read instead of at module load, so it may consult config the boot fills in later.
      if (enabledCache === undefined)
        enabledCache = typeof enabledOption === "function" ? enabledOption() : enabledOption;
      return enabledCache;
    }
    static get name() {
      return moduleNames(refName).ServiceClass;
    }
    static [INJECT_META] = {};
    readonly logger = new Logger(this.constructor.name);
    declare readonly __database?: DatabaseAdaptor;
    constructor() {
      // eslint-disable-next-line no-constructor-return -- a library's class writes its fields on what this returns
      return ComposedFields.compose(this, new.target, Service, extSrvs) as Service;
    }
    onInit(): Promise<void> | void {
      //
    }
    onServe(): Promise<void> | void {
      //
    }
    onDestroy(): Promise<void> | void {
      //
    }
    async transaction<T>(fn: () => PromiseOrObject<T>): Promise<T> {
      return await databaseOf(this, "transaction").transaction(fn);
    }
    async afterCommit(fn: () => unknown) {
      await databaseOf(this, "afterCommit").afterCommit(() => AfterCommitHooks.run(fn, this.logger));
    }
  };
  applyMixins(srvRef, extSrvs, avoidKeys);
  Object.assign(srvRef[INJECT_META], ...extSrvs.map((srv) => srv[INJECT_META]), injectInfoMap);
  const onInitFns = extSrvs.map((srv) => srv.prototype.onInit);
  const onServeFns = extSrvs.map((srv) => srv.prototype.onServe);
  const onDestroyFns = extSrvs.map((srv) => srv.prototype.onDestroy);
  Object.assign(srvRef.prototype, {
    async _libsOnInit(this: Service) {
      // Wrapped so a sync hook's throw rejects instead of stranding the promises earlier hooks already started.
      await Promise.all([...onInitFns, this.onInit].map(async (onInit) => await onInit?.call(this)));
    },
    async _libsOnServe(this: Service) {
      await Promise.all([...onServeFns, this.onServe].map(async (onServe) => await onServe?.call(this)));
    },
    async _libsOnDestroy(this: Service) {
      await Promise.all([...onDestroyFns, this.onDestroy].map(async (onDestroy) => await onDestroy?.call(this)));
    },
  });

  if (serviceType === "database") {
    const preCreateFns = extSrvs.map((srv) => srv.prototype._preCreate);
    const postCreateFns = extSrvs.map((srv) => srv.prototype._postCreate);
    const preUpdateFns = extSrvs.map((srv) => srv.prototype._preUpdate);
    const postUpdateFns = extSrvs.map((srv) => srv.prototype._postUpdate);
    const preRemoveFns = extSrvs.map((srv) => srv.prototype._preRemove);
    const postRemoveFns = extSrvs.map((srv) => srv.prototype._postRemove);
    // `avoidKeys` hides lib remove hooks from the prototype, but bulk removal skips them, so the planner must know.
    Object.assign(srvRef, {
      [LIBS_REMOVE_HOOK]: preRemoveFns.some(Boolean) || postRemoveFns.some(Boolean),
    });
    Object.assign(srvRef.prototype, {
      async __libsPreCreate(this: DatabaseService, data: DatabaseServiceData) {
        let result = data;
        for (const preCreate of preCreateFns) if (preCreate) result = await preCreate.call(this, result);
        if (this._preCreate) result = await this._preCreate(result);
        return result;
      },
      async __libsPostCreate(this: DatabaseService, doc: DatabaseServiceDoc) {
        let result = doc;
        for (const postCreate of postCreateFns) if (postCreate) result = await postCreate.call(this, result);
        if (this._postCreate) result = await this._postCreate(result);
        return result;
      },
      async __libsPreUpdate(this: DatabaseService, id: string, data: DatabaseServicePatch) {
        let result = data;
        for (const preUpdate of preUpdateFns) if (preUpdate) result = await preUpdate.call(this, id, result);
        if (this._preUpdate) result = await this._preUpdate(id, result);
        return result;
      },
      async __libsPostUpdate(this: DatabaseService, doc: DatabaseServiceDoc) {
        let result = doc;
        for (const postUpdate of postUpdateFns) if (postUpdate) result = await postUpdate.call(this, result);
        if (this._postUpdate) result = await this._postUpdate(result);
        return result;
      },
      async __libsPreRemove(this: DatabaseService, id: string) {
        for (const preRemove of preRemoveFns) await preRemove?.call(this, id);
        if (this._preRemove) await this._preRemove(id);
      },
      async __libsPostRemove(this: DatabaseService, doc: DatabaseServiceDoc) {
        let result = doc;
        for (const postRemove of postRemoveFns) if (postRemove) result = await postRemove.call(this, result);
        if (this._postRemove) result = await this._postRemove(result);
        return result;
      },
    });
  }

  return srvRef;
}
