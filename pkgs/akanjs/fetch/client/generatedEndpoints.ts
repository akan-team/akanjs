import { crudEndpointsOf, type CrudVerb, sliceNames, slicePageArgs } from "akanjs/common";
import type { SerializedArg, SerializedEndpoint, SerializedSignal, SerializedSlice } from "akanjs/signal";

/** @internal */
export class GeneratedEndpoints {
  static mountedGuards(signal: SerializedSignal, verb: CrudVerb) {
    if (signal.crud?.[verb] === false) return undefined;
    const guards = verb === "get" ? signal.getGuards : (signal[`${verb}Guards`] ?? signal.cruGuards);
    return guards?.some((guard) => guard !== "None") ? guards : undefined;
  }

  static paginationArgs(sortKeys?: string[]): SerializedArg[] {
    return slicePageArgs.map(({ name, refName }) => ({
      type: "search",
      name,
      refName,
      ...(name === "sort" && sortKeys?.length ? { oneOf: sortKeys } : {}),
    }));
  }

  static crud(refName: string, signal: SerializedSignal) {
    // Stamped on here, where these endpoints are born, so every reader sees one resolved field.
    const mcp = (verb: CrudVerb) => ({
      ...(signal.mcp?.[verb] !== undefined ? { mcp: signal.mcp[verb] } : {}),
      ...(signal.agents?.[verb] === false ? { agents: false as const } : {}),
    });
    const endpoint: { [key: string]: SerializedEndpoint } = {};
    for (const { key, verb, type, returns, args } of crudEndpointsOf(refName)) {
      const guards = GeneratedEndpoints.mountedGuards(signal, verb);
      if (!guards) continue;
      endpoint[key] = {
        type,
        args: args.map(({ type: argType, name, of }) =>
          of === "id"
            ? { type: argType, name, refName: "ID" }
            : { type: argType, name, refName, modelType: "input" as const },
        ),
        returns: { refName, modelType: returns },
        guards,
        ...mcp(verb),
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
