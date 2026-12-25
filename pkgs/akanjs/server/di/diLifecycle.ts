import type { DatabaseMode } from "akanjs";
import { type BackendEnv, DatabaseModes, INTERNAL_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import { FetchClient } from "akanjs/fetch";
import {
  type Adaptor,
  type AdaptorCls,
  AgentSecret,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  InjectError,
  InjectInfo,
  type LlmOption,
  type QueueAdaptor,
  type ScheduleAdaptor,
  type Scheduler,
  type Service,
  type ServiceCls,
  srv,
  type WebsocketAdaptor,
} from "akanjs/service";
import { agent as agentSignal } from "../../signal/agent.signal";
import { agentTurnConstant, agentTurnDocument } from "../../signal/agentTurn";
import { Base, BaseEndpoint, BaseInternal } from "../../signal/base.signal";
import type { Endpoint, EndpointCls } from "../../signal/endpoint";
import type { Internal } from "../../signal/internal";
import { Logging, type MiddlewareCls, Timeout } from "../../signal/middleware";
import { FetchSerializer } from "../../signal/serializer";
import type { ServerSignal, ServerSignalCls } from "../../signal/serverSignal";
import { SignalRegistry } from "../../signal/signalRegistry";
import type { AkanLib, DatabaseModule, ScalarModule, ServiceModule } from "../akanLib";
import { createDefaultAkanOption } from "../akanOption";
import { MachineAccount } from "../machine/machineAccount";
import type { JobQueue } from "../metrics/queueGauges";
import type { WebProxyRegistration } from "../proxy";
import { CascadeRunner, DatabaseResolver, ServiceResolver, SignalResolver } from "../resolver";
import { UnmountedRoutes } from "../resolver/unmountedRoutes";
import type { SignalRoutes, WebsocketRoutes } from "../routeTypes";
import { ModuleSelection } from "./moduleSelection";
import {
  collectPredefinedDependencies,
  getPredefinedAdaptor,
  predefinedAdaptorRole,
  resolveDatabaseMode,
} from "./predefinedAdaptor";
import { collectAdaptors, resolveAdaptorHierarchy, resolveServiceHierarchy } from "./resolveHierarchy";
import { StartCheck } from "./startCheck";
import {
  assertUniqueRegistrations,
  type DiModuleCandidate,
  isDestroyableUse,
  normalizeAdaptorRefName,
  normalizeServiceRefName,
  normalizeSignalRefName,
  reasonMessage,
  type Registration,
  runStage,
  throwStageFailures,
} from "./utils";

export interface DiLifecycleProps {
  env: BackendEnv;
  modules?: string[];
  enableModules?: string[];
  disableModules?: string[];
  disableLibs?: string[];
}

export class DiLifecycle {
  readonly logger: Logger = new Logger("DiLifecycle");
  readonly registry = getDefaultInjectRegistry();
  readonly live = getDefaultLiveRegistry();
  readonly hierarchy = {
    adaptorStages: [] as string[][],
    serviceStages: [] as string[][],
  };
  readonly #env: BackendEnv;
  readonly #libs: AkanLib[];
  readonly #database = new Map<string, DatabaseModule>();
  readonly #service = new Map<string, ServiceModule>();
  readonly #scalar = new Map<string, ScalarModule>();
  readonly #adaptor = new Map<string, AdaptorCls>();
  readonly #modelStores: string[] = [];
  readonly #middleware = new Map<string, MiddlewareCls>();
  readonly webProxies: WebProxyRegistration[] = [];
  readonly disabledModules = new Map<string, string>();
  readonly #unmounted: DiModuleCandidate[] = [];
  readonly initTimings = new Map<string, number>();
  readonly #predefinedAdaptor;
  readonly #cascade = new CascadeRunner();

  get modules(): {
    database: ReadonlyMap<string, DatabaseModule>;
    service: ReadonlyMap<string, ServiceModule>;
    scalar: ReadonlyMap<string, ScalarModule>;
    adaptor: ReadonlyMap<string, AdaptorCls>;
    middleware: ReadonlyMap<string, MiddlewareCls>;
  } {
    return {
      database: this.#database,
      service: this.#service,
      scalar: this.#scalar,
      adaptor: this.#adaptor,
      middleware: this.#middleware,
    };
  }

  #allModules(): (ServiceModule | DatabaseModule)[] {
    return [...this.#service.values(), ...this.#database.values()];
  }

  static #envOn(...names: string[]) {
    return !names.some((name) => process.env[name] === "false" || process.env[name] === "0");
  }

  constructor(
    { env, modules = [], enableModules = [], disableModules = [], disableLibs = [] }: DiLifecycleProps,
    ...libs: AkanLib[]
  ) {
    //? A disabled lib's constants still register on import, and an app disables a lib to step around its clash.
    ConstantRegistry.assertConsistentRefNames(disableLibs);
    this.#env = env;
    const databaseMode = resolveDatabaseMode();
    this.logger.debug(`Database mode: ${DatabaseModes.describe(databaseMode)}`);
    // Copied: "single" mode hands back the shared module-scope object, and applyAdaptor overrides mutate per app.
    this.#predefinedAdaptor = { ...getPredefinedAdaptor(databaseMode) };
    this.#libs = libs;
    this.#service.set("base", {
      service: srv.base,
      signal: SignalRegistry.registerService("base" as const, BaseInternal, BaseEndpoint, Base),
    });
    // A lib still carrying its own `agent` module wins the refName below (candidates merge last).
    const frameworkAgent: ServiceModule | null = DiLifecycle.#envOn("AKAN_AGENT", "AKAN_PUBLIC_AGENT")
      ? { service: srv.agent, signal: agentSignal }
      : null;
    if (frameworkAgent) this.#service.set("agent", frameworkAgent);
    this.#middleware.set(Logging.refName, Logging);
    // Always registered: it gives a declared `timeout` its meaning and stands aside when none is declared.
    this.#middleware.set(Timeout.refName, Timeout);
    const defaultOption = createDefaultAkanOption();
    defaultOption.getMiddlewares().forEach((middleware) => {
      this.#middleware.set(middleware.refName, middleware);
    });
    this.webProxies.push(...defaultOption.getWebProxies());
    const databaseCandidates = new Map<string, DiModuleCandidate>();
    const serviceCandidates = new Map<string, DiModuleCandidate>();
    // Last writer wins like the candidate maps, so disabling a lib never takes a module it did not provide.
    const moduleLibs = new Map<string, string>();
    libs.forEach((lib) => {
      lib.option.getMiddlewares().forEach((middleware) => {
        this.#middleware.set(middleware.refName, middleware);
      });
      lib.option.getAdaptorOverrides().forEach(({ role, adaptor }) => {
        const roleKey = Object.entries(predefinedAdaptorRole).find(([, roleCls]) => roleCls === role)?.[0];
        if (!roleKey) {
          this.logger.warn(`applyAdaptor got an unknown role "${role.refName}" — override ignored`);
          return;
        }
        (this.#predefinedAdaptor as Record<string, AdaptorCls>)[roleKey] = adaptor;
      });
      this.webProxies.push(...lib.option.getWebProxies());
      lib.database.forEach((mod) => {
        databaseCandidates.set(mod.constant.refName, { refName: mod.constant.refName, module: mod });
        moduleLibs.set(mod.constant.refName, lib.name);
      });
      lib.service.forEach((mod) => {
        serviceCandidates.set(mod.service.srv.refName, { refName: mod.service.srv.refName, module: mod });
        moduleLibs.set(mod.service.srv.refName, lib.name);
      });
      lib.scalar.forEach((mod) => {
        this.#scalar.set(mod.constant.refName, mod);
      });
    });
    //? Last, so it runs innermost: it reads the account the libs' middlewares resolved and owns `account.machine`.
    this.#middleware.set(MachineAccount.refName, MachineAccount);
    const candidates = new Map<string, DiModuleCandidate>([...databaseCandidates, ...serviceCandidates]);
    new ModuleSelection({
      candidates,
      moduleLibs,
      libNames: libs.map((lib) => lib.name),
      builtinRefNames: [...this.#service.keys()],
      logger: this.logger,
    })
      .disabledReasons({ modules, enableModules, disableModules, disableLibs })
      .forEach((reason, refName) => {
        this.disabledModules.set(refName, reason);
        const candidate = candidates.get(refName);
        if (candidate) this.#unmounted.push(candidate);
      });
    databaseCandidates.forEach(({ refName, module }) => {
      if (this.disabledModules.has(refName)) return;
      this.#database.set(refName, module as DatabaseModule);
    });
    serviceCandidates.forEach(({ refName, module }) => {
      if (this.disabledModules.has(refName)) return;
      this.#service.set(refName, module as ServiceModule);
    });
    if (frameworkAgent && this.#service.get("agent") !== frameworkAgent)
      this.logger.info("agent relay is provided by a lib module — the framework's is skipped");
    if (!this.#scalar.has("agentTurn"))
      this.#scalar.set("agentTurn", { constant: agentTurnConstant, database: agentTurnDocument });
    this.#assertUniqueInternalJobs();
    this.#assertUniqueSignalNames();
    const adaptorClaims = new Map<string, AdaptorCls>();
    const adaptorRegistrations: Registration[] = [];
    const claimAdaptor = (adaptorCls: AdaptorCls, owner: string) => {
      const claimed = adaptorClaims.get(adaptorCls.refName);
      if (claimed === adaptorCls) return;
      if (!claimed) adaptorClaims.set(adaptorCls.refName, adaptorCls);
      adaptorRegistrations.push({ key: adaptorCls.refName, owner });
    };
    for (const [role, adaptorCls] of Object.entries(this.#predefinedAdaptor))
      claimAdaptor(adaptorCls, `predefined adaptor "${role}"`);
    for (const adaptor of collectPredefinedDependencies(this.#predefinedAdaptor)) {
      this.#adaptor.set(adaptor.refName, adaptor);
      claimAdaptor(adaptor, "a predefined adaptor's dependency");
    }
    this.#database.forEach((mod) => {
      const { adaptor, schema } = DatabaseResolver.resolveDatabase(mod.constant, mod.database);
      this.#adaptor.set(adaptor.refName, adaptor);
      this.#modelStores.push(adaptor.refName);
      claimAdaptor(adaptor, `database module "${mod.constant.refName}"`);
      this.#cascade.register(mod.constant, schema, mod.service.srv);
    });
    for (const service of this.#allModules().map((mod) => mod.service.srv)) {
      for (const adaptor of collectAdaptors([service])) {
        this.#adaptor.set(adaptor.refName, adaptor);
        claimAdaptor(adaptor, `service "${service.refName}"`);
      }
    }
    assertUniqueRegistrations("adaptor", adaptorRegistrations);
  }

  async startProblems(modes: DatabaseMode[]) {
    return await new StartCheck({
      database: this.#database,
      service: this.#service,
      adaptor: this.#declaredAdaptors(),
      adaptorRole: new Map<AdaptorCls, AdaptorCls>(this.#declaredRoles()),
      cascade: this.#cascade,
      modes,
    }).problems();
  }

  async initializeAll(): Promise<SignalRoutes> {
    return await this.#unwound(() => this.#initializeAll());
  }

  /**
   * The database and the adaptors it is built on, and nothing else: no service, no signal and no other adaptor starts.
   * `models` opens each model's store beside it.
   */
  async initializeDatabase({ models = false }: { models?: boolean } = {}) {
    await this.#unwound(async () => {
      this.initTimings.clear();
      await this.#initStage("uses", () => this.#initializeUses());
      const wanted = [this.#predefinedAdaptor.database.refName, ...(models ? this.#modelStores : [])];
      await this.#initStage("adaptors", () => this.#initializeAdaptor(wanted));
    });
  }

  async initializeQueue() {
    await this.#unwound(async () => {
      this.initTimings.clear();
      await this.#initStage("uses", () => this.#initializeUses());
      await this.#initStage("adaptors", () => this.#initializeAdaptor([this.#predefinedAdaptor.queue.refName]));
    });
  }

  // Unwinds on failure: stage siblings that succeeded are live, and a retrying caller would accumulate them.
  async #unwound<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      await this.destroyAll().catch((destroyError: unknown) => {
        this.logger.warn(`Failed to unwind a partial init: ${reasonMessage(destroyError)}`);
      });
      throw error;
    }
  }

  async #initializeAll(): Promise<SignalRoutes> {
    this.initTimings.clear();
    await this.#initStage("uses", () => this.#initializeUses());
    await this.#initStage("adaptors", () => this.#initializeAdaptor());
    await this.#initStage("serverSignals", () => this.#initializeServerSignal());
    await this.#initStage("services", () => this.#initializeService());
    await this.#initStage("internals", () => this.#initializeInternal());
    const {
      routes: sliceRoutes,
      wsRoutes: sliceWsRoutes,
      routeOptions: sliceRouteOptions,
    } = await this.#initStage("slices", () => this.#initializeSlice());
    const {
      routes: endpointRoutes,
      wsRoutes: endpointWsRoutes,
      routeOptions: endpointRouteOptions,
    } = await this.#initStage("endpoints", () => this.#initializeEndpoint());
    const routes: SignalRoutes["routes"] = {};
    SignalResolver.mergeHttpRoutes(routes, sliceRoutes);
    SignalResolver.mergeHttpRoutes(routes, endpointRoutes);
    UnmountedRoutes.answer(routes, this.#unmounted, this.disabledModules);
    return {
      routes,
      wsRoutes: { ...sliceWsRoutes, ...endpointWsRoutes },
      routeOptions: { ...(sliceRouteOptions ?? {}), ...(endpointRouteOptions ?? {}) },
    };
  }

  /** Each service's `onServe`, in the order `onInit` ran in. */
  async serveAll() {
    await this.#initStage("serve", async () => {
      for (const [stageIdx, stage] of this.hierarchy.serviceStages.entries())
        await runStage(
          `serve[stage=${stageIdx}]`,
          stage.map((refName) => ({
            label: `service:${refName}`,
            run: async () => await this.live.service.get(refName)?._libsOnServe(),
          })),
        );
    });
  }

  /** Jobs another server mode runs are named too: they go to the same queue. */
  jobQueue(): JobQueue {
    const metas = this.#allModules().map(({ signal: { internal } }) => Object.entries(internal[INTERNAL_META]));
    const names = metas.flat().flatMap(([key, { type }]) => (type === "process" ? [key] : []));
    return { queue: this.#ofRole<QueueAdaptor>("queue"), names };
  }

  async settleJobs(budgetMs: number) {
    try {
      this.#ofRole<ScheduleAdaptor>("schedule")?.halt?.();
      await this.#ofRole<QueueAdaptor>("queue")?.drain?.(budgetMs);
    } catch (error) {
      this.logger.warn(`Failed to settle the jobs: ${reasonMessage(error)}`);
    }
  }

  async destroyAll() {
    await this.#timed("Running destroy internals...", "Destroy internals", () =>
      this.runSchedulerDestroy().catch((error: unknown) => {
        this.logger.warn(`Error in destroy internals: ${error instanceof Error ? error.message : String(error)}`);
      }),
    );
    await this.#timed("Destroying services...", "Destroy services", () =>
      this.#destroyStages(this.hierarchy.serviceStages, "service", this.live.service, (service) =>
        service._libsOnDestroy(),
      ),
    );
    await this.#timed("Destroying adaptors...", "Destroy adaptors", () =>
      this.#destroyStages(this.hierarchy.adaptorStages, "adaptor", this.live.adaptor, (adaptor) => adaptor.onDestroy()),
    );
    await this.#timed("Destroying uses...", "Destroy uses", () => this.destroyUses());
  }

  async #initStage<T>(stage: string, run: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const result = await run();
    this.initTimings.set(stage, performance.now() - start);
    return result;
  }

  async #timed(startMessage: string, doneLabel: string, run: () => Promise<unknown>) {
    const now = Date.now();
    this.logger.verbose(startMessage);
    await run();
    this.logger.verbose(`${doneLabel} in ${Date.now() - now}ms`);
  }

  //? The scheduler, its locks and the queue know a job by its method name alone, so two modules' `sync` run as one.
  //? Each kind keeps its own table (init, destroy, the queue; cron, interval and timeout share the locks), so an
  //? `initialize sync` beside a `process sync` never collided and stays legal.
  static readonly #jobScopes: { [type: string]: string } = {
    init: "init",
    destroy: "destroy",
    process: "process",
    cron: "schedule",
    interval: "schedule",
    timeout: "schedule",
  };
  #assertUniqueInternalJobs() {
    const jobs = this.#allModules().flatMap(({ signal: { internal } }) =>
      Object.entries(internal[INTERNAL_META])
        .filter(([, { type }]) => type !== "resolveField")
        .map(([key, { type }]) => ({
          key,
          owner: `the ${type} of "${internal.refName}"`,
          scope: DiLifecycle.#jobScopes[type] ?? type,
        })),
    );
    assertUniqueRegistrations("internal", jobs);
  }

  //? `fetch.*` is one table across modules and a socket frame names only its route: the last module mounted would win.
  #assertUniqueSignalNames() {
    const signals = [
      ...[...this.#service.values()].map(({ signal: { endpoint } }) => ({
        refName: endpoint.baseName,
        signal: FetchSerializer.serializeServiceSignal(endpoint),
      })),
      ...[...this.#database.values()].map(({ signal: { endpoint, slice } }) => ({
        refName: endpoint.baseName,
        signal: FetchSerializer.serializeDatabaseSignal(slice, endpoint),
      })),
    ];
    const claims = signals.map(({ refName, signal }) => ({ refName, ...FetchClient.claimsOf(refName, signal) }));
    const owned = (table: "handlers" | "sockets") =>
      claims.flatMap(({ refName, ...claimed }) =>
        claimed[table].map(({ key, by }) => ({ key, owner: `${by} of "${refName}"` })),
      );
    assertUniqueRegistrations("fetch", owned("handlers"));
    assertUniqueRegistrations("socket", owned("sockets"));
  }

  registerSchedule(serverMode: "federation" | "batch" | "all") {
    const internals = this.#allModules().map((mod) => mod.signal.internal);
    const failures: { label: string; reason: unknown }[] = [];
    for (const internalCls of internals) {
      try {
        const internal = this.registry.internal.get(internalCls);
        if (!internal) throw new InjectError("notRegistered", `Internal "${internalCls.refName}" is not registered`);
        SignalResolver.resolveSchedule(internalCls, internal as Internal, serverMode);
      } catch (err) {
        failures.push({ label: `schedule:${internalCls.refName}`, reason: err });
      }
    }
    throwStageFailures("schedule", failures, internals.length);
  }

  async startBackups(isRunning: () => boolean) {
    if (!process.env.AKAN_BACKUP_SCHEDULE?.trim()) return;
    const { BackupSchedule } = await import("../ops/backupSchedule");
    const backups = await BackupSchedule.prepare({
      scheduler: this.#getScheduler(),
      getAdaptor: (refName) => this.getAdaptor(refName),
    });
    if (isRunning()) backups?.register();
  }

  async runSchedulerInit() {
    await this.#getScheduler()._runInit();
  }

  async runSchedulerDestroy() {
    await this.#getScheduler()._runDestroy();
  }

  async #destroyStages<T extends { logger: Logger }>(
    stages: string[][],
    kind: string,
    live: Map<string, T>,
    destroy: (instance: T) => unknown,
  ) {
    for (const stage of [...stages].reverse()) {
      await Promise.allSettled(
        stage.map(async (refName) => {
          const instance = live.get(refName);
          if (!instance) return;
          try {
            const now = Date.now();
            instance.logger.verbose(`${refName} ${kind} destroying...`);
            await destroy(instance);
            instance.logger.verbose(`${refName} ${kind} destroyed in ${Date.now() - now}ms`);
          } catch (error) {
            instance.logger.warn(`Failed to destroy ${refName} ${kind}: ${reasonMessage(error)}`);
          }
        }),
      );
    }
  }

  async destroyUses(): Promise<void> {
    await Promise.allSettled(
      [...this.registry.uses.entries()].map(async ([key, value]) => {
        if (!isDestroyableUse(value)) return;
        try {
          await value.onDestroy();
        } catch (error) {
          this.logger.warn(`Failed to destroy ${key} use: ${reasonMessage(error)}`);
        }
      }),
    );
  }

  #ofRole<T>(role: keyof typeof predefinedAdaptorRole): T | undefined {
    const adaptorCls = this.registry.adaptorRole.get(predefinedAdaptorRole[role]);
    return adaptorCls ? (this.registry.adaptor.get(adaptorCls) as T | undefined) : undefined;
  }

  getWebsocketAdaptor(): WebsocketAdaptor | undefined {
    return this.#ofRole<WebsocketAdaptor>("websocket");
  }

  getByClass(cls: ServiceCls): Service;
  getByClass(cls: ServerSignalCls): ServerSignal;
  getByClass(cls: AdaptorCls): Adaptor;
  getByClass(cls: ServiceCls | ServerSignalCls | AdaptorCls): Service | ServerSignal | Adaptor {
    const service = this.registry.service.get(cls as ServiceCls);
    if (service) return service;

    const serverSignal = this.registry.serverSignal.get(cls as ServerSignalCls);
    if (serverSignal) return serverSignal;

    const adaptorCls = this.registry.adaptorRole.get(cls as AdaptorCls) ?? (cls as AdaptorCls);
    const adaptor = this.registry.adaptor.get(adaptorCls);
    if (adaptor) return adaptor;

    throw new InjectError("notInitialized", `Dependency "${cls.refName}" is not initialized.`);
  }

  getService<T = Service>(refName: string): T {
    const { serviceCls, service } = this.registry;
    return DiLifecycle.#lookup("Service", normalizeServiceRefName(refName), serviceCls, service) as T;
  }

  getSignal<T = ServerSignal>(refName: string): T {
    const { serverSignalCls, serverSignal } = this.registry;
    return DiLifecycle.#lookup("Server signal", normalizeSignalRefName(refName), serverSignalCls, serverSignal) as T;
  }

  getAdaptor<T = Adaptor>(refName: string): T {
    const { adaptorCls, adaptor, internalCls, internal } = this.registry;
    const name = normalizeAdaptorRefName(refName);
    //? A module's internal is an adaptor the container keeps in a map of its own, under its `<module>Internal` name.
    if (!adaptorCls.has(name) && name.endsWith("Internal"))
      return DiLifecycle.#lookup("Internal", name, internalCls, internal) as T;
    return DiLifecycle.#lookup("Adaptor", name, adaptorCls, adaptor) as T;
  }

  static #lookup<C, I>(label: string, refName: string, classes: Map<string, C>, instances: Map<C, I>): I {
    const cls = classes.get(refName);
    if (!cls) throw new InjectError("notRegistered", `${label} "${refName}" is not registered.`);
    const instance = instances.get(cls);
    if (!instance) throw new InjectError("notInitialized", `${label} "${refName}" is not initialized.`);
    return instance;
  }

  #getScheduler(): Scheduler {
    const scheduler = this.#ofRole<Scheduler>("schedule");
    if (!scheduler) throw new InjectError("notRegistered", "Scheduler is not registered");
    return scheduler;
  }

  async #initializeUses() {
    // `llmOption` is seeded first so the predefined LLM adaptor always resolves its `use`, with or without an app.
    const llmOption = Object.assign({}, ...this.#libs.map((lib) => lib.option.getLlm(this.#env))) as LlmOption;
    AgentSecret.use(llmOption.apiKey);
    const entries: { key: string; owner: string; value: unknown }[] = [
      { key: "llmOption", owner: "the framework", value: llmOption },
      ...this.#libs.flatMap((lib) =>
        lib.option.getUses(this.#env).map(([key, value]) => ({ key, owner: `lib "${lib.name}"`, value })),
      ),
    ];
    assertUniqueRegistrations("use", entries);
    await runStage(
      "uses",
      entries.map(({ key, value }) => ({
        label: `uses:${key}`,
        run: async () => {
          const useValue = value instanceof Promise ? await value : value;
          this.registry.uses.set(key, useValue);
        },
      })),
    );
  }

  #declaredAdaptors() {
    return new Map<string, AdaptorCls>([
      ...Object.values(this.#predefinedAdaptor).map((adaptorCls) => [adaptorCls.refName, adaptorCls] as const),
      ...this.#adaptor.entries(),
    ]);
  }

  #declaredRoles() {
    return Object.entries(this.#predefinedAdaptor).map(
      ([role, adaptorCls]) =>
        [predefinedAdaptorRole[role as keyof typeof predefinedAdaptorRole], adaptorCls as AdaptorCls] as const,
    );
  }

  async #initializeAdaptor(wanted?: string[]) {
    const adaptorMap = this.#declaredAdaptors();
    for (const [roleCls, adaptorCls] of this.#declaredRoles()) {
      this.registry.adaptorRole.set(roleCls, adaptorCls);
      this.registry.adaptorCls.set(roleCls.refName, roleCls);
    }
    const { stages: adaptorStages } = resolveAdaptorHierarchy(adaptorMap, this.registry.adaptorRole, wanted);
    this.hierarchy.adaptorStages = adaptorStages;

    for (const [stageIdx, stage] of adaptorStages.entries()) {
      await runStage(
        `adaptor[stage=${stageIdx}]`,
        stage.map((refName) => ({
          label: `adaptor:${refName}`,
          run: async () => {
            const adaptorCls = adaptorMap.get(refName);
            if (!adaptorCls) throw new InjectError("notRegistered", `Adaptor "${refName}" is not registered`);
            const adaptor = new adaptorCls();
            await InjectInfo.resolveInjection(adaptor, adaptorCls, this.registry, this.#env);
            const start = Date.now();
            adaptor.logger.verbose(`${refName} adaptor initializing...`);
            await adaptor.onInit?.();
            this.live.adaptor.set(refName, adaptor);
            this.registry.adaptorCls.set(refName, adaptorCls);
            this.registry.adaptor.set(adaptorCls, adaptor);
            for (const [role, roleAdaptorCls] of Object.entries(predefinedAdaptorRole)) {
              if (this.#predefinedAdaptor[role as keyof typeof predefinedAdaptorRole] === adaptorCls) {
                this.registry.adaptor.set(roleAdaptorCls, adaptor);
              }
            }
            adaptor.logger.verbose(`${refName} adaptor initialized in ${Date.now() - start}ms`);
          },
        })),
      );
    }
  }

  async #initializeServerSignal() {
    const serverSignalClsEntries = this.#allModules().map(
      (mod) => [mod.signal.server.refName, mod.signal.server] as const,
    );
    await runStage(
      "serverSignal",
      serverSignalClsEntries.map(([refName, serverSignalCls]) => ({
        label: `serverSignal:${refName}`,
        run: async () => {
          const serverSignal = new serverSignalCls();
          await InjectInfo.resolveInjection(serverSignal, serverSignalCls, this.registry, this.#env);
          SignalResolver.resolveServerSignal(serverSignalCls, { registry: this.registry, live: this.live });
          this.registry.serverSignalCls.set(refName, serverSignalCls);
          this.registry.serverSignal.set(serverSignalCls, serverSignal);
        },
      })),
    );
  }

  async #initializeService() {
    const serviceMap = new Map<string, ServiceCls>(
      this.#allModules().map((mod) => [mod.service.srv.refName, mod.service.srv] as const),
    );
    const { stages: serviceStages } = resolveServiceHierarchy(serviceMap);
    this.hierarchy.serviceStages = serviceStages;

    for (const [stageIdx, stage] of serviceStages.entries()) {
      await runStage(
        `service[stage=${stageIdx}]`,
        stage.map((refName) => ({
          label: `service:${refName}`,
          run: async () => {
            const serviceCls = serviceMap.get(refName);
            if (!serviceCls) throw new InjectError("notRegistered", `Service "${refName}" is not registered`);
            if (serviceCls.type === "database") {
              const databaseModule = this.#database.get(serviceCls.refName);
              if (!databaseModule)
                throw new InjectError("notRegistered", `Database "${serviceCls.refName}" is not registered`);
              ServiceResolver.resolveDatabaseService(databaseModule.database, serviceCls, this.#cascade);
            }
            const service = new serviceCls();
            await InjectInfo.resolveInjection(service, serviceCls, this.registry, this.#env);
            InjectInfo.bindDatabase(service, this.registry);
            await service._libsOnInit();
            this.live.service.set(refName, service);
            this.registry.serviceCls.set(refName, serviceCls);
            this.registry.service.set(serviceCls, service);
            service.logger.verbose(`${refName} service initialized`);
          },
        })),
      );
    }
    // Sealed after every onInit: remove listeners registered there count, and an unmounted target fails here.
    this.#cascade.seal((refName: string) => this.getService(refName));
  }

  async #initializeInternal() {
    const internalClsEntries = this.#allModules().map(
      (mod) => [mod.signal.internal.refName, mod.signal.internal] as const,
    );
    await runStage(
      "internal",
      internalClsEntries.map(([refName, internalCls]) => ({
        label: `internal:${refName}`,
        run: async () => {
          const internal = new internalCls();
          await InjectInfo.resolveInjection(internal, internalCls, this.registry, this.#env);
          this.registry.internalCls.set(refName, internalCls);
          this.registry.internal.set(internalCls, internal);
          this.live.internal.set(refName, internal);
        },
      })),
    );
  }

  async #initializeSlice(): Promise<SignalRoutes> {
    const sliceClsEntries = [...this.#database.values()].map(
      (mod) => [mod.signal.slice.refName, mod.signal.slice] as const,
    );
    const routes: SignalRoutes["routes"] = {};
    const routeOptions: NonNullable<SignalRoutes["routeOptions"]> = {};
    const wsRoutes: WebsocketRoutes = {};
    const liveKeys: string[] = [];
    await runStage(
      "slice",
      sliceClsEntries.map(([refName, sliceCls]) => ({
        label: `slice:${refName}`,
        run: async () => {
          const sliceEndpointCls = SignalResolver.resolveSlice(sliceCls);
          const sliceEndpoint = new sliceEndpointCls();
          await InjectInfo.resolveInjection(sliceEndpoint, sliceEndpointCls, this.registry, this.#env);
          this.#mountEndpoint(sliceEndpointCls, sliceEndpoint, { routes, wsRoutes, routeOptions });
          this.registry.endpointCls.set(refName, sliceEndpointCls);
          this.registry.endpoint.set(sliceEndpointCls, sliceEndpoint);
          this.live.sliceCls.set(sliceCls.baseName, sliceCls);
          liveKeys.push(...SignalResolver.registerLiveSync(sliceCls, { registry: this.registry, live: this.live }));
        },
      })),
    );
    if (liveKeys.length) this.logger.verbose(`Live sync: ${liveKeys.length} live slice(s) — ${liveKeys.join(", ")}`);
    return { routes, wsRoutes, routeOptions };
  }

  #mountEndpoint(endpointCls: EndpointCls, endpoint: Endpoint, into: Required<SignalRoutes>) {
    const resolved = SignalResolver.resolveEndpoint(endpointCls, endpoint, {
      registry: this.registry,
      env: this.#env,
      live: this.live,
      middleware: this.#middleware,
    });
    SignalResolver.mergeHttpRoutes(into.routes, resolved.routes);
    Object.assign(into.routeOptions, resolved.routeOptions);
    Object.assign(into.wsRoutes, resolved.wsRoutes);
  }

  async #initializeEndpoint(): Promise<SignalRoutes> {
    const endpointClsEntries = this.#allModules().map(
      (mod) => [mod.signal.endpoint.refName, mod.signal.endpoint] as const,
    );
    const routes: SignalRoutes["routes"] = {};
    const routeOptions: NonNullable<SignalRoutes["routeOptions"]> = {};
    const wsRoutes: WebsocketRoutes = {};
    await runStage(
      "endpoint",
      endpointClsEntries.map(([refName, endpointCls]) => ({
        label: `endpoint:${refName}`,
        run: async () => {
          const endpoint = new endpointCls();
          await InjectInfo.resolveInjection(endpoint, endpointCls, this.registry, this.#env);
          this.#mountEndpoint(endpointCls, endpoint as Endpoint, { routes, wsRoutes, routeOptions });
          this.registry.endpointCls.set(refName, endpointCls);
          this.registry.endpoint.set(endpointCls, endpoint);
          this.live.endpointCls.set(endpointCls.baseName, endpointCls);
        },
      })),
    );
    return { routes, wsRoutes, routeOptions };
  }
}
