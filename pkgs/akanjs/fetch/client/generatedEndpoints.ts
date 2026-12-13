import { modelNames, sliceNames } from "akanjs/common";
import type { SerializedArg, SerializedEndpoint, SerializedSignal, SerializedSlice } from "akanjs/signal";

export class GeneratedEndpoints {
  static mountedGuards(signal: SerializedSignal, verb: "get" | "create" | "update" | "remove") {
    if (signal.crud?.[verb] === false) return undefined;
    const guards = verb === "get" ? signal.getGuards : (signal[`${verb}Guards`] ?? signal.cruGuards);
    return guards?.some((guard) => guard !== "None") ? guards : undefined;
  }

  static paginationArgs(sortKeys?: string[]): SerializedArg[] {
    return [
      { type: "search", name: "skip", refName: "Int" },
      { type: "search", name: "limit", refName: "Int" },
      { type: "search", name: "sort", refName: "String", ...(sortKeys?.length ? { oneOf: sortKeys } : {}) },
    ];
  }

  static crud(refName: string, signal: SerializedSignal) {
    const names = modelNames(refName);
    const createGuards = GeneratedEndpoints.mountedGuards(signal, "create");
    const updateGuards = GeneratedEndpoints.mountedGuards(signal, "update");
    const removeGuards = GeneratedEndpoints.mountedGuards(signal, "remove");
    // Stamped on here, where these endpoints are born, so every reader sees one resolved field.
    const mcp = (verb: keyof NonNullable<SerializedSignal["mcp"]>) => ({
      ...(signal.mcp?.[verb] !== undefined ? { mcp: signal.mcp[verb] } : {}),
      ...(signal.agents?.[verb] === false ? { agents: false as const } : {}),
    });
    const endpoint: { [key: string]: SerializedEndpoint } = {};
    if (GeneratedEndpoints.mountedGuards(signal, "get")) {
      endpoint[names.model] = {
        type: "query",
        args: [{ type: "param", name: names.modelId, refName: "ID" }],
        returns: { refName, modelType: "full" },
        guards: signal.getGuards,
        ...mcp("get"),
      };
      endpoint[names.lightModel] = {
        type: "query",
        args: [{ type: "param", name: names.modelId, refName: "ID" }],
        returns: { refName, modelType: "light" },
        guards: signal.getGuards,
        ...mcp("get"),
      };
    }
    if (createGuards) {
      endpoint[names.createModel] = {
        type: "mutation",
        args: [{ type: "body", name: "data", refName, modelType: "input" }],
        returns: { refName, modelType: "full" },
        guards: createGuards,
        ...mcp("create"),
      };
    }
    if (updateGuards) {
      endpoint[names.updateModel] = {
        type: "mutation",
        args: [
          { type: "param", name: names.modelId, refName: "ID" },
          { type: "body", name: "data", refName, modelType: "input" },
        ],
        returns: { refName, modelType: "full" },
        guards: updateGuards,
        ...mcp("update"),
      };
    }
    if (removeGuards) {
      endpoint[names.removeModel] = {
        type: "mutation",
        args: [{ type: "param", name: names.modelId, refName: "ID" }],
        returns: { refName, modelType: "full" },
        guards: removeGuards,
        ...mcp("remove"),
      };
    }
    return endpoint;
  }

  static slice(refName: string, suffix: string, slice: SerializedSlice): { [key: string]: SerializedEndpoint } {
    const names = sliceNames(refName, suffix).endpoint;
    // One `mcp: false` on `init()` covers both the list and the aggregate.
    const mcp = {
      ...(slice.mcp !== undefined ? { mcp: slice.mcp } : {}),
      ...(slice.agents === false ? { agents: false as const } : {}),
    };
    const endpoint: { [key: string]: SerializedEndpoint } = {
      [names.list]: {
        type: "query",
        args: [...slice.args, ...GeneratedEndpoints.paginationArgs(slice.sortKeys)],
        returns: { refName, modelType: "light", arrDepth: 1 },
        guards: slice.guards,
        ...mcp,
      },
      [names.insight]: {
        type: "query",
        args: [...slice.args],
        returns: { refName, modelType: "insight" },
        guards: slice.guards,
        ...mcp,
      },
    };
    // Room args are the slice's own, so the client builds the server's room id; `Any`, as the Light inside was
    // masked and serialized on the way out.
    if (slice.live)
      endpoint[names.live] = {
        type: "pubsub",
        args: slice.args.map((arg) => ({ ...arg, type: "room" as const })),
        returns: { refName: "Any" },
        guards: slice.guards,
        mcp: false,
      };
    return endpoint;
  }
}
