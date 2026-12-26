import { endpointNames, type FetchPolicy, type Logger, modelNames, sliceNames } from "akanjs/common";
import type { SerializedArg, SerializedEndpoint, SerializedSignal, SerializedSlice } from "akanjs/signal";
import type { SliceMeta } from "../fetchType";
import type { CallHost } from "./callHost";
import type { ClientHandlers } from "./clientHandlers";
import type { FetchHandler, UnknownRecord } from "./fetchClientTypes";
import { GeneratedEndpoints } from "./generatedEndpoints";
import { HttpCall } from "./httpCall";
import { ModelRuntimes } from "./modelRuntimes";
import { helpersOf, mergeSerializedSignalInto, sharedSignalRegistry } from "./signalCatalog";
import { sliceGetInitOf, sliceInitOf } from "./sliceInitCall";
import { emitCallOf, listenCallOf, subscribeCallOf } from "./socketCalls";

export interface SignalFacts {
  readonly logger: Logger;
  readonly serializedSignal: { [key: string]: SerializedSignal };
  readonly slice: Record<string, SliceMeta>;
  readonly sortKeyMap: Map<string, string[]>;
  readonly sortValueMap: Map<string, { [key: string]: { [path: string]: 1 | -1 } }>;
  readonly filterQueryMap: Map<string, { [queryKey: string]: SerializedArg[] }>;
}

/** Turns signals into the handlers and facts of one client, its own and those another client of the process shared. */
export class SignalRegistrar {
  #own: { [key: string]: SerializedSignal } = {};
  #sharedRegistryAppliedVersion = 0;

  constructor(
    private readonly facts: SignalFacts,
    private readonly handlers: ClientHandlers,
    private readonly host: CallHost,
  ) {}

  get own() {
    return this.#own;
  }

  sync() {
    if (this.#sharedRegistryAppliedVersion === sharedSignalRegistry.version) return;
    this.apply(sharedSignalRegistry.signal, { share: false });
    this.#sharedRegistryAppliedVersion = sharedSignalRegistry.version;
  }

  //? Never shared again: what a client holds came through the registry, and a new version makes every client apply it all.
  takeOver(source: SignalRegistrar) {
    this.apply(source.facts.serializedSignal, { share: false });
    this.#own = { ...source.facts.serializedSignal };
    this.#sharedRegistryAppliedVersion = source.#sharedRegistryAppliedVersion;
  }

  apply(serializedSignal: { [key: string]: SerializedSignal }, { share }: { share: boolean }) {
    if (share && Object.keys(serializedSignal).length > 0) {
      //? Only a client already holding every earlier share is current after its own; another still owes a sync.
      const isSynced = this.#sharedRegistryAppliedVersion === sharedSignalRegistry.version;
      for (const [refName, signal] of Object.entries(serializedSignal)) {
        mergeSerializedSignalInto(sharedSignalRegistry.signal, refName, signal);
        mergeSerializedSignalInto(this.#own, refName, signal);
      }
      sharedSignalRegistry.version++;
      if (isSynced) this.#sharedRegistryAppliedVersion = sharedSignalRegistry.version;
    }
    for (const [refName, signal] of Object.entries(serializedSignal))
      mergeSerializedSignalInto(this.facts.serializedSignal, refName, signal);
    // Registered from the merged entry: a lib's signal applied after the app's must not mount the lib's facts again.
    for (const refName of Object.keys(serializedSignal)) {
      const signal = this.facts.serializedSignal[refName];
      if (!signal) continue;
      for (const [key, endpoint] of Object.entries(signal.endpoint))
        this.#registerEndpoint(key, endpoint, signal.prefix);
      if (signal.slice) {
        this.#registerModel(refName, signal);
        for (const [suffix, slice] of Object.entries(signal.slice))
          this.#registerSlice(refName, suffix, slice, signal.prefix);
      }
      if (signal.filter) {
        this.facts.sortKeyMap.set(refName, signal.filter.sortKeys);
        if (signal.filter.sorts) this.facts.sortValueMap.set(refName, signal.filter.sorts);
        this.facts.filterQueryMap.set(refName, signal.filter.filter);
      }
    }
  }

  #registerEndpoint(key: string, endpoint: SerializedEndpoint, prefix?: string) {
    switch (endpoint.type) {
      case "query":
      case "mutation":
        this.handlers.set(key, () => new HttpCall(this.host, key, endpoint, prefix).handler);
        return;
      case "pubsub":
        this.handlers.set(endpointNames(key).subscribe, () => subscribeCallOf(this.host, key, endpoint));
        return;
      case "message":
        this.handlers.set(key, () => emitCallOf(this.host, key, endpoint));
        this.handlers.set(endpointNames(key).listen, () => listenCallOf(this.host, key, endpoint));
        return;
      default:
        this.facts.logger.error(`Unsupported endpoint type: ${endpoint.type}`);
        break;
    }
  }

  #registerModel(refName: string, signal: SerializedSignal) {
    const names = modelNames(refName);
    // The tab-wide client may have applied a lib's signal first; a later slice denying a verb takes its handler back.
    this.handlers.dropGenerated(refName, Object.values(names));
    const endpoint = GeneratedEndpoints.crud(refName, signal);
    Object.entries(endpoint).forEach(([key, value]) => {
      this.handlers.set(key, () => new HttpCall(this.host, key, value, signal.prefix).handler, refName);
    });

    const helpers = helpersOf(signal);
    const handlerFor = (key: string, owner: string) => this.handlers.require(key, owner);
    if (helpers.view) {
      this.handlers.set(
        names.viewModel,
        () => ModelRuntimes.modelHandleFn(refName, names.modelView, () => handlerFor(names.model, names.viewModel)),
        refName,
      );
      this.handlers.set(
        names.getModelView,
        () => ModelRuntimes.modelObjFn(refName, () => handlerFor(refName, names.getModelView)),
        refName,
      );
    }
    if (helpers.edit) {
      this.handlers.set(
        names.editModel,
        () => ModelRuntimes.modelHandleFn(refName, names.modelEdit, () => handlerFor(names.model, names.editModel)),
        refName,
      );
      this.handlers.set(
        names.getModelEdit,
        () => ModelRuntimes.modelObjFn(refName, () => handlerFor(refName, names.getModelEdit)),
        refName,
      );
    }
    if (helpers.merge) {
      this.handlers.set(
        names.mergeModel,
        () =>
          ((modelOrId: string | { id: string }, data: UnknownRecord, option?: FetchPolicy) => {
            const id = typeof modelOrId === "string" ? modelOrId : modelOrId.id;
            const changed = Object.keys(data).filter((field) => data[field] !== undefined);
            return this.handlers.require(names.updateModel, names.mergeModel)(id, data, { ...option, changed });
          }) as FetchHandler,
        refName,
      );
    }
  }

  #registerSlice(refName: string, suffix: string, slice: SerializedSlice, prefix?: string) {
    const names = sliceNames(refName, suffix);

    const endpoint = GeneratedEndpoints.slice(refName, suffix, slice);
    // Through `#registerEndpoint`: a slice may also generate a pubsub entry, which is no request.
    Object.entries(endpoint).forEach(([key, value]) => {
      this.#registerEndpoint(key, value, prefix);
    });

    this.facts.slice[names.slice] = ModelRuntimes.sliceOf(refName, names.slice, slice.args.length);
    this.handlers.set(names.endpoint.init, () => sliceInitOf(this.handlers, names, { refName, suffix, slice }));
    this.handlers.set(names.endpoint.getInit, () => sliceGetInitOf(this.handlers, names));
  }
}
