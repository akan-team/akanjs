import { endpointNames, modelNames, sliceNames } from "akanjs/common";
import type { SerializedEndpoint, SerializedSignal } from "akanjs/signal";
import type { FetchClaim } from "./fetchClientTypes";
import { GeneratedEndpoints } from "./generatedEndpoints";
import { helpersOf } from "./signalCatalog";

/** @internal */
export class FetchClaims {
  /** The `fetch.*` names a module's signal registers, and the bare socket route of each pubsub and message. */
  static of(refName: string, signal: SerializedSignal) {
    const handlers: FetchClaim[] = [];
    const sockets: FetchClaim[] = [];
    const claim = (key: string, endpoint: SerializedEndpoint, by: string) => {
      handlers.push({ key: endpoint.type === "pubsub" ? endpointNames(key).subscribe : key, by });
      if (endpoint.type === "message") handlers.push({ key: endpointNames(key).listen, by });
      if (endpoint.type === "pubsub" || endpoint.type === "message") sockets.push({ key, by });
    };
    for (const [key, endpoint] of Object.entries(signal.endpoint))
      claim(key, endpoint, `the ${endpoint.type} "${key}"`);
    if (!signal.slice) return { handlers, sockets };
    const generated = "the generated CRUD";
    for (const [key, endpoint] of Object.entries(GeneratedEndpoints.crud(refName, signal)))
      claim(key, endpoint, generated);
    const names = modelNames(refName);
    const helpers = helpersOf(signal);
    const helperKeys = [
      ...(helpers.view ? [names.viewModel, names.getModelView] : []),
      ...(helpers.edit ? [names.editModel, names.getModelEdit] : []),
      ...(helpers.merge ? [names.mergeModel] : []),
      names.addModelFiles,
    ];
    for (const key of helperKeys) handlers.push({ key, by: generated });
    for (const [suffix, slice] of Object.entries(signal.slice)) {
      const by = suffix ? `the slice "${suffix}"` : "the root slice";
      for (const [key, endpoint] of Object.entries(GeneratedEndpoints.slice(refName, suffix, slice)))
        claim(key, endpoint, by);
      const { init, getInit } = sliceNames(refName, suffix).endpoint;
      handlers.push({ key: init, by }, { key: getInit, by });
    }
    return { handlers, sockets };
  }
}
